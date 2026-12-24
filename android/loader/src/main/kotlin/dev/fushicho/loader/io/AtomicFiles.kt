package dev.fushicho.loader.io

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.nio.file.FileVisitResult
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.SimpleFileVisitor
import java.nio.file.StandardCopyOption
import java.nio.file.attribute.BasicFileAttributes

/** Crash-safe file writes: write a temp file in the same folder, fsync, then rename over the target. */
object AtomicFiles {
    /**
     * @param sync waits until the bytes are on the disk, so the file also survives the phone losing
     *   power. Without it the file is as safe when Discord's process dies, which is enough for files
     *   that every start writes again or checks (counters, native.js, the extracted core): each
     *   sync holds up Discord's start.
     */
    fun write(target: File, bytes: ByteArray, sync: Boolean = true) {
        val dir = target.absoluteFile.parentFile ?: throw IOException("no parent folder for $target")
        if (!dir.isDirectory && !dir.mkdirs() && !dir.isDirectory) throw IOException("cannot create folder $dir")
        if (target.isDirectory) throw IOException("${target.name} is a folder")

        // Hidden ".tmp" name, so a half-written plugin is never picked up as *.js.
        val tmp = File.createTempFile("." + target.name.take(40) + ".", ".tmp", dir)
        try {
            FileOutputStream(tmp).use { out ->
                out.write(bytes)
                out.flush()
                if (sync) out.fd.sync()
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

    /** The temp names [write] makes: `.<name>.<digits>.tmp`. */
    private val TEMP_NAME = Regex("\\..+\\.\\d+\\.tmp")

    /**
     * Deletes the temp files that writes left in [dir] and its folders when their process was ended
     * in the middle of one (last changed before [before]). Returns how many. Links are not followed.
     */
    fun sweep(dir: File, before: Long): Int {
        var removed = 0
        if (!dir.isDirectory) return removed
        Files.walkFileTree(dir.toPath(), object : SimpleFileVisitor<Path>() {
            override fun visitFile(file: Path, attrs: BasicFileAttributes): FileVisitResult {
                if (attrs.isRegularFile && attrs.lastModifiedTime().toMillis() < before && TEMP_NAME.matches(file.fileName.toString())) {
                    if (Files.deleteIfExists(file)) removed++
                }
                return FileVisitResult.CONTINUE
            }

            // Files come and go while Discord runs; one that can't be looked at is left alone.
            override fun visitFileFailed(file: Path, exc: IOException) = FileVisitResult.CONTINUE
        })
        return removed
    }

    fun writeText(target: File, text: String, sync: Boolean = true) = write(target, text.toByteArray(Charsets.UTF_8), sync)
}
