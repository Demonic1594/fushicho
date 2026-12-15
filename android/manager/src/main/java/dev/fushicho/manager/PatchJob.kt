// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.content.Context
import android.net.Uri
import android.os.storage.StorageManager
import android.provider.OpenableColumns
import dev.fushicho.manager.core.ApkSet
import dev.fushicho.manager.core.ApkSets
import dev.fushicho.manager.core.ApkZip
import dev.fushicho.manager.core.FileNames
import dev.fushicho.manager.core.Fushicho
import dev.fushicho.manager.core.InstallPlan
import dev.fushicho.manager.core.InstallPlans
import dev.fushicho.manager.core.PlannedApk
import dev.fushicho.manager.core.Planned
import dev.fushicho.manager.core.SigningKey
import dev.fushicho.manager.core.Storage
import dev.fushicho.manager.core.ZipKind
import org.lsposed.patch.util.Logger
import java.io.File
import java.io.IOException

/** A failure with a message meant for the user (no stack trace needed). */
class UserFacingException(message: String) : Exception(message)

/** What a finished patch run hands to the installer. */
data class PatchResult(val packageName: String, val outputs: List<File>, val needsUninstall: Boolean)

/**
 * The slow part, run off the main thread: gather Discord's APKs, check storage, patch with LSPatch.
 * All files live in no-backup app storage so a process restart (for example while the system
 * uninstall dialog is open) doesn't lose the patched APKs.
 */
class PatchJob(
    private val context: Context,
    private val log: (String) -> Unit,
    private val progress: (String, Int) -> Unit,
) {
    private val pm = context.packageManager
    private val work = Workspace(context)

    /** "Install Fushicho" / "Update loader": the source is the Discord installed on the phone. */
    fun fromInstalled(options: PatchOptions): PatchResult {
        val found = DiscordInfo.find(pm, work.scratch)
        val plan = when (val p = InstallPlans.forInstalledSource(found?.summary, signingKey().certificateSha256())) {
            is Planned.Error -> throw UserFacingException(p.message)
            is Planned.Ok -> p.value
        }
        checkNotNull(found) // forInstalledSource returns an error when Discord is missing
        log("Found ${found.summary.packageName} ${found.summary.versionName} (${found.summary.versionCode}), state: ${plan.state}")
        val set = when (val s = ApkSets.fromInstalled(found.appInfo.sourceDir, found.appInfo.splitSourceDirs)) {
            is Planned.Error -> throw UserFacingException(s.message)
            is Planned.Ok -> s.value
        }
        val inputBytes = set.totalBytes()
        // Re-patching unpacks the originals stored inside the patched APKs (about half their size).
        checkStorage(inputBytes, if (plan.repatchFromInstalled) inputBytes / 2 else 0)
        val inputs = if (plan.repatchFromInstalled) {
            log("Discord is already patched: recovering the original APKs stored inside it")
            recoverOriginals(set)
        } else {
            stage(set, move = false)
        }
        return patch(found.summary.packageName, inputs, plan, options)
    }

    /** "Use APK files": the user picked APKs or one .apks/.xapk/.apkm bundle. */
    fun fromUris(uris: List<Uri>, options: PatchOptions): PatchResult {
        if (uris.isEmpty()) throw UserFacingException("No files were selected.")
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
        val alreadyPatched = ApkZip.isLSPatched(set.base.source)
        if (!alreadyPatched) checkStorage(set.totalBytes(), 0)
        val inputs = if (alreadyPatched) {
            log("The selected files are already patched: recovering the original APKs inside them")
            checkStorage(set.totalBytes(), set.totalBytes() / 2)
            recoverOriginals(set)
        } else {
            stage(set, move = true)
        }
        val (pkg, versionCode) = DiscordInfo.archivePackage(pm, inputs.first())
            ?: throw UserFacingException("Android can't read the base APK. Is it a complete, unmodified Discord APK?")
        if (pkg !in Fushicho.DISCORD_PACKAGES) throw UserFacingException("These files are not Discord (package $pkg).")
        val found = DiscordInfo.find(pm, work.scratch)?.takeIf { it.summary.packageName == pkg }
        val plan = InstallPlans.forFileSource(found?.summary, signingKey().certificateSha256())
        InstallPlans.downgradeProblem(found?.summary, plan, versionCode)?.let { throw UserFacingException(it) }
        log("Selected $pkg ($versionCode), ${inputs.size} APK file(s)")
        return patch(pkg, inputs, plan, options)
    }

    private fun patch(pkg: String, inputs: List<File>, plan: InstallPlan, options: PatchOptions): PatchResult {
        val loader = bundledLoader()
        val key = signingKey()
        log("Embedding Fushicho loader ${DiscordInfo.archiveVersion(pm, loader)}")
        log("Patching ${inputs.size} APK file(s) with LSPatch (signature bypass level ${options.sigBypassLevel}, " +
            "files access ${if (options.filesAccess) "on" else "off"})")
        val outputs = Patcher.patch(inputs, loader, work.out, key, options, log) { stage, index, total ->
            val (label, percent) = stageProgress(stage, index, total)
            progress(label, percent)
        }
        if (outputs.isEmpty()) throw UserFacingException("LSPatch produced no output.")
        work.reset(work.input)
        work.reset(work.picked)
        log("Patched: " + outputs.joinToString { it.name })
        return PatchResult(pkg, outputs, plan.needsUninstall)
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
        val free = freeBytes(work.root)
        log("Storage: APKs ${Storage.mb(inputBytes)}, free ${Storage.mb(free)}")
        Storage.check(inputBytes, stagedBytes, free)?.let { throw UserFacingException(it) }
    }

    /** Free space including cache Android may clear on request; falls back to the plain figure. */
    private fun freeBytes(dir: File): Long = try {
        val sm = context.getSystemService(StorageManager::class.java) ?: throw IOException("no StorageManager")
        sm.getAllocatableBytes(sm.getUuidForPath(dir))
    } catch (e: Exception) {
        dir.usableSpace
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
