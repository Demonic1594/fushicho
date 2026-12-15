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
import dev.fushicho.manager.core.KnownSigners
import dev.fushicho.manager.core.PlannedApk
import dev.fushicho.manager.core.Planned
import dev.fushicho.manager.core.RunSteps
import dev.fushicho.manager.core.SignerChecks
import dev.fushicho.manager.core.SignerVerdict
import dev.fushicho.manager.core.SigningKey
import dev.fushicho.manager.core.StepId
import dev.fushicho.manager.core.Storage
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
    val packageName: String,
    val outputs: List<File>,
    val needsUninstall: Boolean,
    val signerConfirmed: Boolean,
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

    /** "Install Fushicho" / "Update loader": the source is the Discord installed on the phone. */
    fun fromInstalled(options: PatchOptions): PatchResult {
        val (found, plan) = step(StepId.CHECK_DISCORD) {
            val found = DiscordInfo.find(pm, work.scratch)
            val plan = when (val p = InstallPlans.forInstalledSource(found?.summary, existingKeySha(work))) {
                is Planned.Error -> throw UserFacingException(p.message)
                is Planned.Ok -> p.value
            }
            checkNotNull(found) // forInstalledSource returns an error when Discord is missing
            val d = found.summary
            log("Found ${d.packageName} ${d.versionName} (${d.versionCode}), state: ${plan.state}")
            learnFromInstalled(found, plan.state)
            steps.succeed(StepId.CHECK_DISCORD, "${d.versionName} (${d.versionCode}), ${plan.state.name.lowercase().replace('_', ' ')}")
            found to plan
        }
        val pkg = found.summary.packageName
        val set = step(StepId.COLLECT_FILES) {
            val set = when (val s = ApkSets.fromInstalled(found.appInfo.sourceDir, found.appInfo.splitSourceDirs)) {
                is Planned.Error -> throw UserFacingException(s.message)
                is Planned.Ok -> s.value
            }
            steps.succeed(StepId.COLLECT_FILES, "${set.apks.size} APK file(s), ${Storage.mb(set.totalBytes())}")
            set
        }
        val inputBytes = set.totalBytes()
        // Re-patching unpacks the originals stored inside the patched APKs (about half their size).
        step(StepId.CHECK_SPACE) { checkStorage(inputBytes, if (plan.repatchFromInstalled) inputBytes / 2 else 0) }
        if (plan.repatchFromInstalled) {
            val recovered = step(StepId.RECOVER_ORIGINALS) {
                log("Discord is already patched: recovering the original APKs stored inside it")
                recoverOriginals(set)
            }
            val confirmed = step(StepId.CHECK_FILES) {
                val mayLearn = KnownSigners.mayLearnFromRecovered(plan.state, SignerStore.lastPatchConfirmed(context, pkg))
                checkSigner(pkg, recovered, learn = mayLearn, pickedFiles = false)
            }
            return patch(pkg, recovered, null, plan, options, confirmed)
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
        return patch(pkg, null, set, plan, options, confirmed)
    }

    /** "Use APK files": the user picked APKs or one .apks/.xapk/.apkm bundle. */
    fun fromUris(uris: List<Uri>, options: PatchOptions): PatchResult {
        if (uris.isEmpty()) throw UserFacingException("No files were selected.")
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
        step(StepId.CHECK_SPACE) { checkStorage(set.totalBytes(), if (alreadyPatched) set.totalBytes() / 2 else 0) }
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
            Triple(pkg, versionCode, checkSigner(pkg, inputs, learn = false, pickedFiles = true))
        }
        val plan = step(StepId.CHECK_DISCORD) {
            val found = DiscordInfo.findPackage(pm, pkg, work.scratch)
            val plan = InstallPlans.forFileSource(found?.summary, existingKeySha(work))
            InstallPlans.downgradeProblem(found?.summary, plan, versionCode)?.let { throw UserFacingException(it) }
            if (found != null) learnFromInstalled(found, plan.state)
            steps.succeed(
                StepId.CHECK_DISCORD,
                if (found == null) "$pkg isn't installed" else "${found.summary.versionName}, ${plan.state.name.lowercase().replace('_', ' ')}",
            )
            plan
        }
        log("Selected $pkg ($versionCode), ${inputs.size} APK file(s)")
        return patch(pkg, inputs, null, plan, options, confirmed)
    }

    /**
     * Compares the signer of the base APK (first of [apks]) with Discord's signers known on this phone (see [SignerChecks]).
     * [learn]: the file is known to be Discord's original (recovered from our own patch of a
     * confirmed source), so its signer is remembered instead of checked. [pickedFiles]: the files
     * came from the user ("Use APK files"), so a split without a valid signature next to a confirmed
     * base is refused. Returns whether it is confirmed.
     */
    private fun checkSigner(pkg: String, apks: List<File>, learn: Boolean, pickedFiles: Boolean): Boolean {
        val actual = DiscordInfo.archiveSigners(pm, apks.first())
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
            steps.succeed(StepId.PATCH_APKS, "${Storage.mb(outputs.sumOf { it.length() })} written")
            outputs
        }
        work.reset(work.input)
        work.reset(work.picked)
        log("Patched: " + outputs.joinToString { it.name })
        return PatchResult(pkg, outputs, plan.needsUninstall, confirmed)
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

    fun signingKey(): SigningKey = SigningKey.loadOrCreate(File(work.keys, "signing.keystore"))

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

    private fun checkStorage(inputBytes: Long, stagedBytes: Long) {
        val free = freeBytes(context, work.root)
        log("Storage: APKs ${Storage.mb(inputBytes)}, free ${Storage.mb(free)}")
        Storage.check(inputBytes, stagedBytes, free)?.let { throw UserFacingException(it) }
        steps.succeed(StepId.CHECK_SPACE, "${Storage.mb(Storage.requiredBytes(inputBytes, stagedBytes))} needed, ${Storage.mb(free)} free")
    }

    companion object {
        /** Free space including cache Android may clear on request; falls back to the plain figure. */
        fun freeBytes(context: Context, dir: File): Long = try {
            val sm = context.getSystemService(StorageManager::class.java) ?: throw IOException("no StorageManager")
            sm.getAllocatableBytes(sm.getUuidForPath(dir))
        } catch (e: Exception) {
            dir.usableSpace
        }

        /** SHA-256 of this manager's signing certificate, or null before the first patch created the key. */
        fun existingKeySha(work: Workspace): String? = runCatching {
            val file = File(work.keys, "signing.keystore")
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
    val input = File(root, "input")
    val picked = File(root, "picked")
    val out = File(root, "out")
    val scratch = File(context.cacheDir, "scratch").apply { mkdirs() }

    fun reset(dir: File) {
        dir.deleteRecursively()
        dir.mkdirs()
    }

    /** Removes everything but the signing key. */
    fun clear() {
        root.deleteRecursively()
        scratch.deleteRecursively()
        root.mkdirs()
        scratch.mkdirs()
    }
}
