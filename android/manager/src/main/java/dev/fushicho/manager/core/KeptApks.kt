// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.Properties

/**
 * Patched APKs kept after a successful install ("Keep patched APKs"), for export or a later
 * reinstall. One set at a time, in its own folder next to (not inside) the work files:
 *
 *     kept-apks/
 *       kept.properties    package=..., files=base-...apk,split_...apk
 *       base-...-lspatched.apk
 *       split_...-lspatched.apk
 */
object KeptApks {
    private const val INFO = "kept.properties"

    /** The kept APKs, base first, or empty. Only files listed in the info file count. */
    fun list(dir: File): List<File> {
        val info = info(dir) ?: return emptyList()
        val files = info.getProperty("files").orEmpty().split(',').filter { it.isNotEmpty() }.map { File(dir, it) }
        return if (files.isNotEmpty() && files.all { it.isFile }) files else emptyList()
    }

    fun packageName(dir: File): String? = if (list(dir).isEmpty()) null else info(dir)?.getProperty("package")

    /**
     * Moves [outputs] into [dir], replacing what was kept before. [outputs] are expected on the same
     * file system (all in no-backup app storage), so nothing is copied. Returns the kept files.
     */
    fun keep(outputs: List<File>, dir: File, packageName: String): List<File> {
        val ordered = outputs.sortedBy { if (it.name.startsWith(LSPatchLayout.SPLIT_PREFIX)) 1 else 0 }
        val staging = File(dir.path + ".new")
        staging.deleteRecursively()
        if (!staging.mkdirs()) throw IOException("Can't create ${staging.path}")
        for (f in ordered) {
            require('/' !in f.name && f.name != INFO) { "Bad file name ${f.name}" }
            Files.move(f.toPath(), File(staging, f.name).toPath(), StandardCopyOption.REPLACE_EXISTING)
        }
        val info = Properties().apply {
            setProperty("package", packageName)
            setProperty("files", ordered.joinToString(",") { it.name })
        }
        File(staging, INFO).outputStream().use { info.store(it, "Fushicho Manager: patched APKs kept after install") }
        dir.deleteRecursively()
        if (!staging.renameTo(dir)) throw IOException("Can't move ${staging.name} into place")
        return list(dir)
    }

    private fun info(dir: File): Properties? {
        val file = File(dir, INFO)
        if (!file.isFile) return null
        return runCatching { Properties().apply { file.inputStream().use(::load) } }.getOrNull()
    }
}
