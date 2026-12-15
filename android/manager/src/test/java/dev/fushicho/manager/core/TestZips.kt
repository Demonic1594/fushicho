// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/** Builds small zip files that look like APKs, bundles and LSPatch outputs. */
object TestZips {
    fun write(file: File, entries: Map<String, ByteArray>): File {
        file.parentFile?.mkdirs()
        ZipOutputStream(file.outputStream()).use { zip ->
            for ((name, data) in entries) {
                zip.putNextEntry(ZipEntry(name))
                zip.write(data)
                zip.closeEntry()
            }
        }
        return file
    }

    fun apk(file: File, withDex: Boolean = true, extra: Map<String, ByteArray> = emptyMap()): File {
        val entries = linkedMapOf("AndroidManifest.xml" to "manifest:${file.name}".toByteArray())
        if (withDex) entries["classes.dex"] = "dex".toByteArray()
        entries.putAll(extra)
        return write(file, entries)
    }

    /** An LSPatch-style output: the original nested at assets/lspatch/origin.apk. */
    fun patched(file: File, original: File, modules: Map<String, ByteArray> = emptyMap(), legacy: Boolean = false): File {
        val entries = linkedMapOf(
            "AndroidManifest.xml" to "patched".toByteArray(),
            (if (legacy) LSPatchLayout.LEGACY_ORIGINAL_APK else LSPatchLayout.ORIGINAL_APK) to original.readBytes(),
        )
        for ((pkg, data) in modules) entries[LSPatchLayout.MODULES_DIR + pkg + ".apk"] = data
        return write(file, entries)
    }
}
