// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.io.File
import java.io.IOException
import java.util.zip.ZipException
import java.util.zip.ZipFile

/** What a picked file turned out to be. */
enum class ZipKind {
    /** A normal APK (has AndroidManifest.xml). */
    APK,

    /** A bundle such as .apks / .xapk / .apkm: a zip with APKs inside and no manifest of its own. */
    BUNDLE,

    /** A zip that is neither. */
    OTHER_ZIP,

    /** Not a readable zip at all. */
    NOT_ZIP,
}

/** Read-only helpers on APK files, using only java.util.zip so they run in plain JVM tests. */
object ApkZip {

    fun kind(file: File): ZipKind = try {
        ZipFile(file).use { zip ->
            when {
                zip.getEntry("AndroidManifest.xml") != null -> ZipKind.APK
                zip.entries().asSequence().any { !it.isDirectory && it.name.endsWith(".apk", true) } -> ZipKind.BUNDLE
                else -> ZipKind.OTHER_ZIP
            }
        }
    } catch (e: ZipException) {
        ZipKind.NOT_ZIP
    } catch (e: IOException) {
        ZipKind.NOT_ZIP
    }

    /** Why the picked file [name] can't be used as an APK, or null when it is one. */
    fun problem(name: String, kind: ZipKind): String? = when (kind) {
        ZipKind.APK -> null
        ZipKind.BUNDLE -> "Select either one bundle file or APK files, not both."
        ZipKind.OTHER_ZIP -> "$name is a zip file without any APK in it."
        ZipKind.NOT_ZIP -> "$name can't be opened. It isn't an APK file, or its download was cut off: download it again."
    }

    /** True if the APK contains code (`classes.dex`). Config splits never do. */
    fun hasDex(file: File): Boolean = try {
        ZipFile(file).use { it.getEntry("classes.dex") != null }
    } catch (e: IOException) {
        false
    }

    /** True if the APK was produced by LSPatch (it then carries the original inside). */
    fun isLSPatched(file: File): Boolean = try {
        ZipFile(file).use { originalEntryName(it) != null }
    } catch (e: IOException) {
        false
    }

    /** Package names of the Xposed modules LSPatch embedded into this (base) APK. */
    fun embeddedModules(file: File): List<String> = try {
        ZipFile(file).use { zip ->
            zip.entries().asSequence()
                .map { it.name }
                .filter { it.startsWith(LSPatchLayout.MODULES_DIR) && it.endsWith(".apk") }
                .map { it.removePrefix(LSPatchLayout.MODULES_DIR).removeSuffix(".apk") }
                .filter { it.isNotEmpty() && '/' !in it }
                .sorted()
                .toList()
        }
    } catch (e: IOException) {
        emptyList()
    }

    /**
     * What tells the content of the entry [name] apart from other files: its size and CRC-32, read
     * from the zip's directory without unpacking anything. LSPatch embeds a module as it is, so a
     * loader inside Discord and the same loader inside the manager have the same id. Null if the
     * entry isn't there or [file] can't be read.
     */
    fun entryId(file: File, name: String): String? = try {
        ZipFile(file).use { zip ->
            zip.getEntry(name)?.takeIf { it.size >= 0 && it.crc >= 0 }?.let { "${it.size}-${it.crc.toString(16)}" }
        }
    } catch (e: IOException) {
        null
    }

    /**
     * Size in bytes of the APK that patching [file] starts from: the original LSPatch stored inside
     * it, or [file] itself when it isn't patched (or can't be read).
     */
    fun originalSize(file: File): Long = try {
        ZipFile(file).use { zip -> originalEntryName(zip)?.let { zip.getEntry(it).size }?.takeIf { it >= 0 } }
    } catch (e: IOException) {
        null
    } ?: file.length()

    /**
     * Copies the original APK that LSPatch stored inside [patched] to [dest].
     * @throws IOException if [patched] is not an LSPatch output.
     */
    fun extractOriginal(patched: File, dest: File) {
        ZipFile(patched).use { zip ->
            val name = originalEntryName(zip)
                ?: throw IOException("${patched.name} is not an LSPatch-patched APK (no original inside)")
            copyEntry(zip, name, dest)
        }
    }

    /** Copies an embedded module APK out of a patched base APK. Returns false if it isn't there. */
    fun extractModule(patchedBase: File, packageName: String, dest: File): Boolean {
        require(packageName.isNotEmpty() && '/' !in packageName && ".." !in packageName) { "Bad package name" }
        ZipFile(patchedBase).use { zip ->
            val name = LSPatchLayout.MODULES_DIR + packageName + ".apk"
            if (zip.getEntry(name) == null) return false
            copyEntry(zip, name, dest)
            return true
        }
    }

    /**
     * Extracts the APKs inside a bundle (.apks/.xapk/.apkm) into [destDir], with sanitized, unique
     * names (entries like `../x.apk` can't escape [destDir]). Nested folders are flattened.
     */
    fun extractBundle(bundle: File, destDir: File): List<File> {
        destDir.mkdirs()
        val out = mutableListOf<File>()
        val used = mutableSetOf<String>()
        ZipFile(bundle).use { zip ->
            zip.entries().asSequence()
                .filter { !it.isDirectory && it.name.endsWith(".apk", ignoreCase = true) }
                .sortedBy { it.name }
                .forEach { entry ->
                    var name = FileNames.sanitize(entry.name)
                    if (!name.endsWith(".apk", true)) name += ".apk"
                    var candidate = name
                    var n = 2
                    while (!used.add(candidate.lowercase())) {
                        candidate = name.removeSuffix(".apk") + "_$n.apk"
                        n++
                    }
                    val dest = File(destDir, candidate)
                    check(dest.canonicalFile.parentFile == destDir.canonicalFile) { "Unsafe entry ${entry.name}" }
                    copyEntry(zip, entry.name, dest)
                    out += dest
                }
        }
        return out
    }

    private fun originalEntryName(zip: ZipFile): String? = when {
        zip.getEntry(LSPatchLayout.ORIGINAL_APK) != null -> LSPatchLayout.ORIGINAL_APK
        zip.getEntry(LSPatchLayout.LEGACY_ORIGINAL_APK) != null -> LSPatchLayout.LEGACY_ORIGINAL_APK
        else -> null
    }

    private fun copyEntry(zip: ZipFile, name: String, dest: File) {
        dest.parentFile?.mkdirs()
        val tmp = File(dest.parentFile, dest.name + ".part")
        zip.getInputStream(zip.getEntry(name)).use { input ->
            tmp.outputStream().use { output -> input.copyTo(output, 1 shl 16) }
        }
        if (dest.exists() && !dest.delete()) throw IOException("Can't replace ${dest.name}")
        if (!tmp.renameTo(dest)) throw IOException("Can't write ${dest.name}")
    }
}
