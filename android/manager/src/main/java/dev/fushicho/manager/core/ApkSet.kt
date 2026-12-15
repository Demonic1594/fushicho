// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.io.File

/** One APK of a (possibly split) app, as it will be handed to LSPatch. */
data class PlannedApk(
    /** Where the file is now. */
    val source: File,
    /**
     * The file name LSPatch must see. LSPatch recognises splits only by the `split_` prefix, and the
     * base is called `base.apk` so that output names stay predictable.
     */
    val stagedName: String,
    val isBase: Boolean,
) {
    /** True when the file has to be copied (or renamed) before LSPatch can read it. */
    val needsStaging: Boolean get() = source.name != stagedName
}

/** A whole app: one base APK and its splits. */
data class ApkSet(val apks: List<PlannedApk>) {
    init {
        require(apks.count { it.isBase } == 1) { "An APK set needs exactly one base APK" }
        require(apks.map { it.stagedName }.toSet().size == apks.size) { "Staged names must be unique" }
    }

    val base: PlannedApk get() = apks.first { it.isBase }
    val splits: List<PlannedApk> get() = apks.filter { !it.isBase }

    /** Total size of the inputs in bytes. */
    fun totalBytes(sizeOf: (File) -> Long = File::length): Long = apks.sumOf { sizeOf(it.source) }
}

/** Result of planning: either a usable set or a message for the user. */
sealed class Planned<out T> {
    data class Ok<T>(val value: T) : Planned<T>()
    data class Error(val message: String) : Planned<Nothing>()
}

/** Abstracts file checks so unusual cases (missing or unreadable splits) can be unit-tested. */
interface FileProbe {
    fun isReadableFile(file: File): Boolean

    companion object {
        val Real = object : FileProbe {
            override fun isReadableFile(file: File) = file.isFile && file.canRead()
        }
    }
}

object ApkSets {

    /**
     * Collects the APKs of an installed app from `ApplicationInfo.sourceDir` and `splitSourceDirs`.
     * Every file must exist and be readable: Android refuses to install a set with a split missing
     * (INSTALL_FAILED_MISSING_SPLIT) and LSPatch must patch them together.
     */
    fun fromInstalled(
        sourceDir: String?,
        splitSourceDirs: Array<String>?,
        probe: FileProbe = FileProbe.Real,
    ): Planned<ApkSet> {
        if (sourceDir.isNullOrBlank()) {
            return Planned.Error("Android did not report where Discord's APK is stored.")
        }
        val base = File(sourceDir)
        if (!probe.isReadableFile(base)) {
            return Planned.Error("Discord's base APK can't be read (${base.name}). Reinstall Discord and try again.")
        }
        val splits = (splitSourceDirs ?: emptyArray()).filter { it.isNotBlank() }.map(::File)
        val missing = splits.filterNot(probe::isReadableFile)
        if (missing.isNotEmpty()) {
            return Planned.Error(
                "Some of Discord's split APKs are missing or unreadable: " +
                    missing.joinToString { it.name } + ". Reinstall Discord from the Play Store and try again."
            )
        }
        val planned = mutableListOf(PlannedApk(base, "base.apk", isBase = true))
        val used = mutableSetOf("base.apk")
        for (split in splits) {
            planned += PlannedApk(split, uniqueName(splitName(split.name), used), isBase = false)
        }
        return Planned.Ok(ApkSet(planned))
    }

    /**
     * Plans APK files the user picked (copied into app storage first). [hasDex] tells whether a file
     * contains `classes.dex`, which only the base APK of a split app has.
     *
     * Rules: one file is the base. Otherwise a file named `base.apk` is the base, else the only file
     * that contains code. Everything else is a split.
     */
    fun fromPicked(files: List<File>, hasDex: (File) -> Boolean): Planned<ApkSet> {
        if (files.isEmpty()) return Planned.Error("No APK files were selected.")
        val baseFile: File = when {
            files.size == 1 -> files[0]
            else -> {
                val byName = files.filter { it.name.equals("base.apk", ignoreCase = true) }
                when {
                    byName.size == 1 -> byName[0]
                    byName.size > 1 -> return Planned.Error("More than one file is named base.apk.")
                    else -> {
                        val withCode = files.filter(hasDex)
                        when (withCode.size) {
                            1 -> withCode[0]
                            0 -> return Planned.Error(
                                "None of the selected files contains Discord's code. Select the base APK too."
                            )
                            else -> return Planned.Error(
                                "Couldn't tell which file is the base APK. Rename it to base.apk, or select " +
                                    "only one version of Discord."
                            )
                        }
                    }
                }
            }
        }
        val used = mutableSetOf("base.apk")
        val planned = mutableListOf(PlannedApk(baseFile, "base.apk", isBase = true))
        for (file in files) {
            if (file == baseFile) continue
            planned += PlannedApk(file, uniqueName(splitName(file.name), used), isBase = false)
        }
        return Planned.Ok(ApkSet(planned))
    }

    /** `config.arm64_v8a.apk` -> `split_config.arm64_v8a.apk`; keeps names that are already right. */
    fun splitName(original: String): String {
        val clean = FileNames.sanitize(original)
        val withExt = if (clean.endsWith(".apk", ignoreCase = true)) clean else "$clean.apk"
        return if (withExt.startsWith(LSPatchLayout.SPLIT_PREFIX)) withExt else LSPatchLayout.SPLIT_PREFIX + withExt
    }

    private fun uniqueName(wanted: String, used: MutableSet<String>): String {
        var name = wanted
        var n = 2
        while (!used.add(name.lowercase())) {
            name = wanted.removeSuffix(".apk") + "_$n.apk"
            n++
        }
        return name
    }
}

object FileNames {
    private val unsafe = Regex("[^A-Za-z0-9._-]")

    /**
     * Makes a single safe file name out of anything (a display name from the document picker or a zip
     * entry): drops directories, replaces unusual characters, never returns `.`/`..` or an empty name.
     */
    fun sanitize(name: String): String {
        val last = name.replace('\\', '/').substringAfterLast('/')
        val cleaned = unsafe.replace(last, "_").trim('.').take(120)
        return cleaned.ifEmpty { "file" }
    }
}
