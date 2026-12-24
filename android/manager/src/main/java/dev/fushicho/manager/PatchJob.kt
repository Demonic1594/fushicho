// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.storage.StorageManager
import android.provider.OpenableColumns
import dev.fushicho.manager.core.ApkSet
import dev.fushicho.manager.core.ApkSignatures
import dev.fushicho.manager.core.ApkSets
import dev.fushicho.manager.core.ApkZip
import dev.fushicho.manager.core.DiscordState
import dev.fushicho.manager.core.FileNames
import dev.fushicho.manager.core.Fushicho
import dev.fushicho.manager.core.InstallPlan
import dev.fushicho.manager.core.InstallPlans
import dev.fushicho.manager.core.KeptApks
import dev.fushicho.manager.core.KnownSigners
import dev.fushicho.manager.core.ManifestRewriteException
import dev.fushicho.manager.core.PatchChoices
import dev.fushicho.manager.core.PlannedApk
import dev.fushicho.manager.core.Planned
import dev.fushicho.manager.core.PostPatch
import dev.fushicho.manager.core.RequiredSplits
import dev.fushicho.manager.core.RunSteps
import dev.fushicho.manager.core.SignerChecks
import dev.fushicho.manager.core.SignerVerdict
import dev.fushicho.manager.core.SigningKey
import dev.fushicho.manager.core.StepId
import dev.fushicho.manager.core.Storage
import dev.fushicho.manager.core.WorkFiles
import dev.fushicho.manager.core.ZipKind
import org.lsposed.patch.util.Logger
import java.io.File
import java.io.IOException

/** A failure with a message meant for the user (no stack trace needed). */
class UserFacingException(message: String) : Exception(message)

/**
 * What a finished patch run hands to the installer. [signerConfirmed]: the input was signed by a
 * certificate Discord is known to use on this phone (or came from the Play Store app itself).
 */
data class PatchResult(
    /** The package the outputs install as: Discord's own, or the separate copy's. */
    val packageName: String,
    val outputs: List<File>,
    val needsUninstall: Boolean,
    val signerConfirmed: Boolean,
    /** SHA-256 of the certificate the outputs are signed with ([SigningKey.certificateSha256]). */
    val keySha256: String,
    /** Keep the outputs after a successful install ([PatchJob.keepInstalledApks]). */
    val keepApks: Boolean = false,
)

/**
 * The slow part, run off the main thread: gather Discord's APKs, check storage and signer, patch with
 * LSPatch. Every phase is reported into [steps]; [onStep] is called whenever a step changes (the
 * install log is saved then). All files live in no-backup app storage so a process restart (for
 * example while the system uninstall dialog is open) doesn't lose the patched APKs.
 */
class PatchJob(
    private val context: Context,
    private val log: (String) -> Unit,
    private val progress: (String, Int) -> Unit,
    private val steps: RunSteps,
    private val onStep: () -> Unit = {},
) {
    private val pm = context.packageManager
    private val work = Workspace(context)

    /** Runs [block] as step [id]: running while it runs, success when it returns (unless it finished the step). */
    private inline fun <T> step(id: StepId, block: () -> T): T {
        steps.start(id)
        onStep()
        val result = block()
        steps.succeed(id)
        onStep()
        return result
    }

    private fun skip(id: StepId, reason: String) {
        steps.skip(id, reason)
        onStep()
    }

    /** The installed app whose APKs are patched, and what happens to the target. */
    private class Source(
        val found: FoundDiscord,
        /** Discord's own package name of what is patched (the original of a separate copy). */
        val discordPackage: String,
        val plan: InstallPlan,
        val targetPackage: String,
    )

    /**
     * "Install Fushicho" / "Update loader": the source is the Discord installed on the phone. With
     * [PatchOptions.separatePackage] the target is the separate copy, and the source is the newer of
     * the official Discord and that copy (see [InstallPlans.forSeparateFromInstalled]).
     */
    fun fromInstalled(options: PatchOptions): PatchResult {
        val separate = separatePackage(options)
        val source = step(StepId.CHECK_DISCORD) {
            val source = if (separate == null) installedSource() else separateSource(separate)
            val d = source.found.summary
            log("Found ${d.packageName} ${d.versionName} (${d.versionCode}), state: ${source.plan.state}")
            if (source.found.summary.originalPackage == null) learnFromInstalled(source.found, source.plan.state)
            steps.succeed(
                StepId.CHECK_DISCORD,
                (if (separate != null && d.packageName == separate) "Separate copy " else "") +
                    "${d.versionName} (${d.versionCode}), ${source.plan.state.name.lowercase().replace('_', ' ')}",
            )
            source
        }
        val found = source.found
        val plan = source.plan
        val pkg = source.discordPackage
        val set = step(StepId.COLLECT_FILES) {
            val set = when (val s = ApkSets.fromInstalled(found.appInfo.sourceDir, found.appInfo.splitSourceDirs)) {
                is Planned.Error -> throw UserFacingException(s.message)
                is Planned.Ok -> s.value
            }
            steps.succeed(StepId.COLLECT_FILES, "${set.apks.size} APK file(s), ${Storage.mb(set.totalBytes())}")
            set
        }
        step(StepId.CHECK_SPACE) { checkStorage(set, plan.repatchFromInstalled, options) }
        if (plan.repatchFromInstalled) {
            val recovered = step(StepId.RECOVER_ORIGINALS) {
                log("${found.summary.packageName} is already patched: recovering the original APKs stored inside it")
                recoverOriginals(set)
            }
            val confirmed = step(StepId.CHECK_FILES) {
                val mayLearn = KnownSigners.mayLearnFromRecovered(plan.state, SignerStore.lastPatchConfirmed(context, found.summary.packageName))
                checkSigner(pkg, recovered, learn = mayLearn, pickedFiles = false)
            }
            return patch(source.targetPackage, recovered, null, plan, options, confirmed)
        }
        skip(StepId.RECOVER_ORIGINALS, "Discord isn't patched yet")
        val confirmed = step(StepId.CHECK_FILES) {
            when (val v = SignerChecks.check(SignerStore.known(context, pkg), found.summary.signerSha256)) {
                is SignerVerdict.Match -> {
                    steps.succeed(StepId.CHECK_FILES, "The installed app, signed by Discord (${short(v.fingerprint)})")
                    true
                }
                else -> {
                    // Not a reason to refuse patching the app the user already runs, but worth saying.
                    log("WARNING: the installed $pkg is not signed with the certificate the Play Store's Discord uses on this phone.")
                    steps.succeed(StepId.CHECK_FILES, "The installed app; its signer isn't confirmed")
                    false
                }
            }
        }
        return patch(source.targetPackage, null, set, plan, options, confirmed)
    }

    private fun installedSource(): Source {
        val found = DiscordInfo.find(pm, work.scratch)
        val plan = when (val p = InstallPlans.forInstalledSource(found?.summary, existingKeySha(work))) {
            is Planned.Error -> throw UserFacingException(p.message)
            is Planned.Ok -> p.value
        }
        checkNotNull(found) // forInstalledSource returns an error when Discord is missing
        return Source(found, found.summary.packageName, plan, found.summary.packageName)
    }

    private fun separateSource(separate: String): Source {
        val official = DiscordInfo.find(pm, work.scratch)
        val copy = separateCopy(separate)
        val planned = when (val p = InstallPlans.forSeparateFromInstalled(official?.summary, copy?.summary, existingKeySha(work))) {
            is Planned.Error -> throw UserFacingException(p.message)
            is Planned.Ok -> p.value
        }
        val found = if (planned.fromCopy) copy!! else official!!
        if (copy != null) log("Separate copy $separate: ${planned.target.state}")
        log(if (planned.fromCopy) "Source: the separate copy (newer than the official Discord, or the only one)" else "Source: ${found.summary.packageName}")
        return Source(found, found.summary.originalPackage ?: found.summary.packageName, planned.plan, separate)
    }

    /** The validated separate package of [options], or null when installing over Discord. */
    private fun separatePackage(options: PatchOptions): String? {
        val name = options.separatePackage ?: return null
        PatchChoices.packageProblem(name)?.let { throw UserFacingException("Separate install: $it") }
        log("Experimental: installing beside the official Discord as $name")
        return name
    }

    /** The separate copy installed as [name], or null; an unrelated app with that name is an error. */
    private fun separateCopy(name: String): FoundDiscord? {
        val copy = DiscordInfo.findPackage(pm, name, work.scratch)
        if (copy == null && DiscordInfo.isInstalled(pm, name)) {
            throw UserFacingException("Another app is already installed as $name. Choose another package name for the separate copy.")
        }
        return copy
    }

    /** Extra space for writing the largest output again when its manifest changes. [inputs]: sizes of the unpatched APKs. */
    private fun rewriteSpace(options: PatchOptions, inputs: List<Long>): Long =
        if (PostPatch.needed(options.separatePackage, options.appName)) 2 * (inputs.maxOrNull() ?: 0) else 0

    /** "Use APK files": the user picked APKs or one .apks/.xapk/.apkm bundle. */
    fun fromUris(uris: List<Uri>, options: PatchOptions): PatchResult {
        if (uris.isEmpty()) throw UserFacingException("No files were selected.")
        val separate = separatePackage(options)
        val set = step(StepId.READ_FILES) {
            work.reset(work.picked)
            val copied = uris.map(::copyUri)
            val files = when {
                copied.size == 1 && ApkZip.kind(copied[0]) == ZipKind.BUNDLE -> {
                    log("Unpacking bundle ${copied[0].name}")
                    ApkZip.extractBundle(copied[0], File(work.picked, "bundle")).also { copied[0].delete() }
                }
                else -> copied
            }
            for (f in files) {
                when (ApkZip.kind(f)) {
                    ZipKind.APK -> Unit
                    ZipKind.BUNDLE -> throw UserFacingException("Select either one bundle file or APK files, not both.")
                    else -> throw UserFacingException("${f.name} is not an APK file.")
                }
            }
            val set = when (val s = ApkSets.fromPicked(files, ApkZip::hasDex)) {
                is Planned.Error -> throw UserFacingException(s.message)
                is Planned.Ok -> s.value
            }
            steps.succeed(StepId.READ_FILES, "${set.apks.size} APK file(s), ${Storage.mb(set.totalBytes())}")
            set
        }
        val alreadyPatched = ApkZip.isLSPatched(set.base.source)
        step(StepId.CHECK_SPACE) { checkStorage(set, alreadyPatched, options) }
        val inputs = if (alreadyPatched) {
            step(StepId.RECOVER_ORIGINALS) {
                log("The selected files are already patched: recovering the original APKs inside them")
                recoverOriginals(set)
            }
        } else {
            skip(StepId.RECOVER_ORIGINALS, "The files aren't patched")
            stage(set, move = true)
        }
        val (pkg, versionCode, confirmed) = step(StepId.CHECK_FILES) {
            val (pkg, versionCode) = DiscordInfo.archivePackage(pm, inputs.first())
                ?: throw UserFacingException("Android can't read the base APK. Is it a complete, unmodified Discord APK?")
            if (pkg !in Fushicho.DISCORD_PACKAGES) throw UserFacingException("These files are not Discord (package $pkg).")
            RequiredSplits.problem(inputs.first(), inputs.drop(1), Build.VERSION.SDK_INT)?.let { throw UserFacingException(it) }
            Triple(pkg, versionCode, checkSigner(pkg, inputs, learn = false, pickedFiles = true))
        }
        val target = separate ?: pkg
        val plan = step(StepId.CHECK_DISCORD) {
            val found = if (separate != null) separateCopy(separate) else DiscordInfo.findPackage(pm, pkg, work.scratch)
            val plan = if (separate != null) InstallPlans.forSeparateTarget(found?.summary, existingKeySha(work))
            else InstallPlans.forFileSource(found?.summary, existingKeySha(work))
            InstallPlans.downgradeProblem(found?.summary, plan, versionCode)?.let { throw UserFacingException(it) }
            if (found != null && separate == null) learnFromInstalled(found, plan.state)
            steps.succeed(
                StepId.CHECK_DISCORD,
                if (found == null) "$target isn't installed" else "${found.summary.versionName}, ${plan.state.name.lowercase().replace('_', ' ')}",
            )
            plan
        }
        log("Selected $pkg ($versionCode), ${inputs.size} APK file(s)" + if (separate != null) ", to install as $separate" else "")
        return patch(target, inputs, null, plan, options, confirmed)
    }

    /**
     * Compares the signer of the base APK (first of [apks]) with Discord's signers known on this phone (see [SignerChecks]).
     * [learn]: the file is known to be Discord's original (recovered from our own patch of a
     * confirmed source), so its signer is remembered instead of checked. [pickedFiles]: the files
     * came from the user ("Use APK files"), so a split without a valid signature next to a confirmed
     * base is refused. Returns whether it is confirmed.
     */
    private fun checkSigner(pkg: String, apks: List<File>, learn: Boolean, pickedFiles: Boolean): Boolean {
        val actual = ApkSignatures.baseSigners(DiscordInfo.archiveSigners(pm, apks.first()), apks.first(), Build.VERSION.SDK_INT)
        // PackageManager can't parse split APKs, so their signatures are read with apksig.
        val splits = apks.drop(1).associate { it.name to ApkSignatures.verifiedSigners(it, Build.VERSION.SDK_INT) }
        SignerChecks.splitProblem(actual, splits)?.let { throw UserFacingException(it) }
        val unreadable = SignerChecks.unreadable(splits)
        if (unreadable.isNotEmpty()) log("Note: the signature of ${unreadable.joinToString()} couldn't be verified")
        if (learn && actual.isNotEmpty()) {
            SignerStore.learn(context, pkg, actual)
            steps.succeed(StepId.CHECK_FILES, "Original from the installed app, certificate ${short(actual.first())}")
            return true
        }
        return when (val v = SignerChecks.check(SignerStore.known(context, pkg), actual)) {
            is SignerVerdict.Reject -> throw UserFacingException(v.message)
            is SignerVerdict.Match -> {
                if (pickedFiles) SignerChecks.unverifiedSplitsProblem(unreadable)?.let { throw UserFacingException(it) }
                log("Signed by Discord (certificate SHA-256 ${KnownSigners.pretty(v.fingerprint)})")
                steps.succeed(StepId.CHECK_FILES, "Signed by Discord (${short(v.fingerprint)})")
                true
            }
            is SignerVerdict.Unconfirmed -> {
                log(SignerChecks.unconfirmedWarning(v.fingerprint))
                steps.succeed(StepId.CHECK_FILES, "Signer not confirmed: ${v.fingerprint?.let(KnownSigners::pretty) ?: "unreadable"}")
                false
            }
        }
    }

    private fun learnFromInstalled(found: FoundDiscord, state: DiscordState) {
        SignerStore.learnFromInstalled(context, found, state)?.let(log)
    }

    private fun short(fingerprint: String) = KnownSigners.pretty(fingerprint).take(23) + "…"

    /** [inputs]: files ready for LSPatch; or [toStage]: an installed set that is copied first. */
    private fun patch(
        pkg: String,
        inputs: List<File>?,
        toStage: ApkSet?,
        plan: InstallPlan,
        options: PatchOptions,
        confirmed: Boolean,
    ): PatchResult {
        val (loader, key) = step(StepId.ADD_LOADER) {
            val loader = bundledLoader()
            val version = DiscordInfo.archiveVersion(pm, loader)
            log("Embedding Fushicho loader $version")
            val key = signingKey()
            steps.succeed(StepId.ADD_LOADER, "Loader $version")
            loader to key
        }
        val count = inputs?.size ?: toStage!!.apks.size
        steps.rename(StepId.PATCH_APKS, "Patch $count APK file${if (count == 1) "" else "s"}")
        val outputs = step(StepId.PATCH_APKS) {
            val files = inputs ?: run {
                steps.note(StepId.PATCH_APKS, "Copying Discord's APK files")
                stage(toStage!!, move = false)
            }
            log("Patching ${files.size} APK file(s) with LSPatch (${options.describe()})")
            val outputs = Patcher.patch(files, loader, work.out, key, options, log) { stage, index, total ->
                val (label, percent) = stageProgress(stage, index, total)
                steps.note(StepId.PATCH_APKS, label)
                progress(label, percent)
            }
            if (outputs.isEmpty()) throw UserFacingException("LSPatch produced no output.")
            if (PostPatch.needed(options.separatePackage, options.appName)) {
                val what = if (options.separatePackage != null) "Renaming to ${options.separatePackage}" else "Setting the app name"
                val rewritten = try {
                    Patcher.postProcess(outputs, key, options, log) { index, total ->
                        val label = "$what: APK $index of $total"
                        steps.note(StepId.PATCH_APKS, label)
                        progress(label, -1)
                    }
                } catch (e: ManifestRewriteException) {
                    throw UserFacingException(e.message ?: "Couldn't change the app's manifest.")
                }
                log("$what: $rewritten APK file(s) rewritten and signed again")
            }
            steps.succeed(StepId.PATCH_APKS, "${Storage.mb(outputs.sumOf { it.length() })} written")
            outputs
        }
        work.reset(work.input)
        work.reset(work.picked)
        log("Patched: " + outputs.joinToString { it.name })
        return PatchResult(pkg, outputs, plan.needsUninstall, confirmed, key.certificateSha256(), options.keepApks)
    }

    /** The loader APK bundled in this manager, copied out of the assets. */
    fun bundledLoader(): File {
        val dest = File(work.root, Fushicho.LOADER_ASSET)
        try {
            context.assets.open(Fushicho.LOADER_ASSET).use { input ->
                val tmp = File(dest.path + ".part")
                tmp.outputStream().use { input.copyTo(it) }
                if (!tmp.renameTo(dest)) throw IOException("Can't write ${dest.name}")
            }
        } catch (e: IOException) {
            throw UserFacingException("This manager build doesn't contain the Fushicho loader. Download the manager again.")
        }
        val pkg = DiscordInfo.archivePackage(pm, dest)?.first
        if (pkg != Fushicho.LOADER_PACKAGE) throw UserFacingException("The bundled loader is damaged (package $pkg).")
        return dest
    }

    fun signingKey(): SigningKey = SigningKey.loadOrCreate(work.signingKeystore)

    private fun stage(set: ApkSet, move: Boolean): List<File> {
        work.reset(work.input)
        return set.apks.sortedByDescending(PlannedApk::isBase).map { apk ->
            if (!apk.needsStaging && !move) return@map apk.source
            val dest = File(work.input, apk.stagedName)
            if (move && apk.source.renameTo(dest)) return@map dest
            apk.source.copyTo(dest, overwrite = true)
            dest
        }
    }

    private fun recoverOriginals(set: ApkSet): List<File> {
        work.reset(work.input)
        return set.apks.sortedByDescending(PlannedApk::isBase).map { apk ->
            val dest = File(work.input, apk.stagedName)
            try {
                ApkZip.extractOriginal(apk.source, dest)
            } catch (e: IOException) {
                throw UserFacingException("${apk.source.name} has no original APK inside: ${e.message}")
            }
            dest
        }
    }

    private fun copyUri(uri: Uri): File {
        val name = displayName(uri)?.let(FileNames::sanitize) ?: "file.apk"
        var dest = File(work.picked, name)
        var n = 2
        while (dest.exists()) {
            dest = File(work.picked, "${n}_$name")
            n++
        }
        try {
            val input = context.contentResolver.openInputStream(uri) ?: throw IOException("can't open")
            input.use { src -> dest.outputStream().use { src.copyTo(it, 1 shl 16) } }
        } catch (e: IOException) {
            dest.delete()
            throw UserFacingException("Couldn't read $name: ${e.message}. If storage is full, free some space.")
        }
        return dest
    }

    private fun displayName(uri: Uri): String? =
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
            if (c.moveToFirst()) c.getString(0) else null
        }

    /** [recover]: [set] is patched already, and the originals inside it are unpacked first. */
    private fun checkStorage(set: ApkSet, recover: Boolean, options: PatchOptions) {
        val sizes = set.apks.map { ApkZip.originalSize(it.source) }
        val inputBytes = sizes.sum()
        val stagedBytes = (if (recover) inputBytes else 0) + rewriteSpace(options, sizes)
        val free = freeBytes(context, work.root)
        val leftovers = WorkFiles.size(listOf(work.input, work.out))
        log("Storage: APKs ${Storage.mb(inputBytes)}, free ${Storage.mb(free)}")
        Storage.check(inputBytes, stagedBytes, free, leftovers)?.let { throw UserFacingException(it) }
        val needed = Storage.requiredBytes(inputBytes, stagedBytes)
        claimSpace((needed - leftovers).coerceAtLeast(0))
        steps.succeed(StepId.CHECK_SPACE, "${Storage.mb(needed)} needed, ${Storage.mb(free + leftovers)} free")
    }

    /**
     * The free space from [freeBytes] includes other apps' cache, which Android only clears when an
     * app asks for the space (StorageManager.getAllocatableBytes); without asking, writing ends in
     * "No space left on device". A refusal is only logged: the space may still be enough.
     */
    private fun claimSpace(bytes: Long) {
        try {
            val sm = context.getSystemService(StorageManager::class.java) ?: return
            sm.allocateBytes(sm.getUuidForPath(work.root), bytes)
        } catch (e: Exception) {
            log("Note: Android didn't make room by clearing cache: ${e.message ?: e.javaClass.simpleName}")
        }
    }

    companion object {
        /** Free space including cache Android may clear on request; falls back to the plain figure. */
        fun freeBytes(context: Context, dir: File): Long = try {
            val sm = context.getSystemService(StorageManager::class.java) ?: throw IOException("no StorageManager")
            sm.getAllocatableBytes(sm.getUuidForPath(dir))
        } catch (e: Exception) {
            dir.usableSpace
        }

        /**
         * The patched APKs kept after the last successful install with "keep patched APKs" on, base
         * first; empty when none are kept. They live in no-backup app storage
         * ([Workspace.kept]), outside the work files, so "Clear work files" keeps them; use
         * [deleteKeptApks] to remove them. For "Export patched APKs".
         */
        fun keptApks(context: Context): List<File> = KeptApks.list(Workspace(context).kept)

        /** The package the kept APKs install as, or null when none are kept. */
        fun keptPackage(context: Context): String? = KeptApks.packageName(Workspace(context).kept)

        fun deleteKeptApks(context: Context) {
            Workspace(context).kept.deleteRecursively()
        }

        /**
         * Call after [pending] was installed successfully, before the work files are cleared: keeps
         * its APKs when the run asked for it ([PatchResult.keepApks]), replacing earlier kept ones;
         * otherwise deletes kept APKs of an earlier run for the same package, which no longer match
         * what is installed (kept APKs of the other app, Discord or the separate copy, stay).
         * Moves the files (no copy). Returns the files kept now (empty when none).
         */
        fun keepInstalledApks(context: Context, pending: Pending): List<File> {
            val dir = Workspace(context).kept
            if (!pending.keepApks) {
                if (KeptApks.packageName(dir) == pending.packageName) dir.deleteRecursively()
                return emptyList()
            }
            return KeptApks.keep(pending.outputs, dir, pending.packageName)
        }

        /** SHA-256 of this manager's signing certificate, or null before the first patch created the key. */
        fun existingKeySha(work: Workspace): String? = runCatching {
            val file = work.signingKeystore
            if (file.isFile) SigningKey.loadOrCreate(file).certificateSha256() else null
        }.getOrNull()
    }

    private fun stageProgress(stage: Logger.Stage, index: Int, total: Int): Pair<String, Int> {
        val within = when (stage) {
            Logger.Stage.READING -> 5
            Logger.Stage.SIGNING -> 10
            Logger.Stage.PACKING_SPLIT -> 50
            Logger.Stage.REWRITING -> 30
            Logger.Stage.INJECTING -> 45
            Logger.Stage.EMBEDDING -> 55
            Logger.Stage.WRITING -> 70
            Logger.Stage.DONE -> 100
        }
        val safeTotal = total.coerceAtLeast(1)
        val overall = (((index - 1).coerceAtLeast(0) * 100 + within) / safeTotal).coerceIn(0, 100)
        val label = when (stage) {
            Logger.Stage.WRITING -> "Writing and signing APK $index of $total (this can take a while)"
            Logger.Stage.DONE -> "Patched APK $index of $total"
            else -> "Patching APK $index of $total: ${stage.name.lowercase().replace('_', ' ')}"
        }
        return label to overall
    }
}

/** Folder layout in no-backup storage. */
class Workspace(context: Context) {
    val root = File(context.noBackupFilesDir, "work").apply { mkdirs() }
    val keys = File(context.noBackupFilesDir, "keys").apply { mkdirs() }
    /** The manager's signing key ([SigningKey]); its password file sits next to it. */
    val signingKeystore get() = File(keys, "signing.keystore")
    /** Patched APKs kept after an install ([PatchJob.keptApks]); not part of the work files. */
    val kept = File(context.noBackupFilesDir, "kept-apks")
    val input = File(root, "input")
    val picked = File(root, "picked")
    val out = File(root, "out")
    val scratch = File(context.cacheDir, "scratch").apply { mkdirs() }

    fun reset(dir: File) {
        dir.deleteRecursively()
        dir.mkdirs()
    }

    /** Removes everything but the signing key and the kept APKs. */
    fun clear() {
        root.deleteRecursively()
        scratch.deleteRecursively()
        root.mkdirs()
        scratch.mkdirs()
    }
}
