package dev.fushicho.loader.io

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

/** Crash-safe file writes: write a temp file in the same folder, fsync, then rename over the target. */
object AtomicFiles {
    fun write(target: File, bytes: ByteArray) {
        val dir = target.absoluteFile.parentFile ?: throw IOException("no parent folder for $target")
        if (!dir.isDirectory && !dir.mkdirs() && !dir.isDirectory) throw IOException("cannot create folder $dir")
        if (target.isDirectory) throw IOException("${target.name} is a folder")

        // Hidden ".tmp" name, so a half-written plugin is never picked up as *.js.
        val tmp = File.createTempFile("." + target.name.take(40) + ".", ".tmp", dir)
        try {
            FileOutputStream(tmp).use { out ->
                out.write(bytes)
                out.flush()
                out.fd.sync()
            }
            try {
                // rename(2): atomic and replaces an existing target on Linux/Android.
                Files.move(tmp.toPath(), target.toPath(), StandardCopyOption.ATOMIC_MOVE)
            } catch (e: Exception) {
                if (!tmp.renameTo(target)) throw IOException("cannot replace $target", e)
            }
        } finally {
            if (tmp.exists()) tmp.delete()
        }
    }

    fun writeText(target: File, text: String) = write(target, text.toByteArray(Charsets.UTF_8))
}
