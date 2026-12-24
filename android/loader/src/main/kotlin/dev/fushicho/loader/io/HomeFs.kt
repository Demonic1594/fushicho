package dev.fushicho.loader.io

import dev.fushicho.loader.logic.SafePath
import java.io.File
import java.io.IOException
import java.nio.file.FileVisitResult
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.Path
import java.nio.file.SimpleFileVisitor
import java.nio.file.attribute.BasicFileAttributes

/**
 * File access for the bridge, confined to the `home` folder. Paths go through [SafePath], and the
 * resolved file must still be inside `home` after symlinks are resolved.
 */
class HomeFs(home: File) {
    val home: File = home.absoluteFile

    companion object {
        /** Largest file fs.read/fs.write will move across the bridge. */
        const val MAX_FILE_BYTES = 16 * 1024 * 1024

        /** Files the core writes again and again: notes for the next start, and a cache it can build again. */
        private val REWRITTEN = setOf("vendetta/start-guard.json", "vendetta/metro-cache.json")

        /**
         * Whether a write of [path] (relative to home, normalized) waits until it is on the disk.
         * Logs and [REWRITTEN] files only have to outlive Discord's process, which they do without:
         * a plugin's start waits for its line in the start guard, and logs/core.log is rewritten
         * up to every 2 s. Settings, plugins and their storage must also survive a dead battery.
         */
        fun needsSync(path: String): Boolean = !path.startsWith("logs/") && path !in REWRITTEN
    }

    fun resolve(path: Any?, allowRoot: Boolean = false): File {
        val rel = SafePath.normalize(path, allowRoot)
        val file = if (rel.isEmpty()) home else File(home, rel)
        val canonicalHome = home.canonicalFile
        // Check the parent's real location so a symlinked folder can't lead outside home.
        // The last segment itself may be a symlink: reads/writes follow it, so check it too.
        val canonical = file.canonicalFile
        if (canonical != canonicalHome && !canonical.path.startsWith(canonicalHome.path + File.separator)) {
            throw SafePath.InvalidPathException("path leaves the Fushicho folder: $path")
        }
        return file
    }

    fun readText(path: Any?): String? {
        val file = resolve(path)
        if (!file.exists()) return null
        if (file.isDirectory) throw IOException("$path is a folder")
        if (file.length() > MAX_FILE_BYTES) throw IOException("$path is larger than $MAX_FILE_BYTES bytes")
        return file.readText(Charsets.UTF_8)
    }

    fun writeText(path: Any?, text: Any?) {
        if (text !is String) throw IllegalArgumentException("text must be a string")
        val bytes = text.toByteArray(Charsets.UTF_8)
        if (bytes.size > MAX_FILE_BYTES) throw IOException("text is larger than $MAX_FILE_BYTES bytes")
        AtomicFiles.write(resolve(path), bytes, sync = needsSync(SafePath.normalize(path)))
    }

    /** Deletes a file, or a folder with everything in it (symlinks are removed, never followed). */
    fun delete(path: Any?): Boolean {
        val file = resolveForDelete(path)
        val p = file.toPath()
        if (!Files.exists(p, LinkOption.NOFOLLOW_LINKS)) return false
        if (Files.isDirectory(p, LinkOption.NOFOLLOW_LINKS)) {
            Files.walkFileTree(p, object : SimpleFileVisitor<Path>() {
                override fun visitFile(f: Path, attrs: BasicFileAttributes): FileVisitResult {
                    Files.delete(f)
                    return FileVisitResult.CONTINUE
                }

                override fun postVisitDirectory(dir: Path, exc: IOException?): FileVisitResult {
                    if (exc != null) throw exc
                    Files.delete(dir)
                    return FileVisitResult.CONTINUE
                }
            })
        } else {
            Files.delete(p)
        }
        return true
    }

    fun exists(path: Any?): Boolean = resolve(path, allowRoot = true).exists()

    /** Names in a folder, sorted. A missing folder gives an empty list. */
    fun list(path: Any?): List<String> {
        val dir = resolve(path, allowRoot = true)
        if (!dir.exists()) return emptyList()
        if (!dir.isDirectory) throw IOException("$path is not a folder")
        return dir.list()?.sorted() ?: emptyList()
    }

    /**
     * For delete the last segment must not be resolved through a symlink (we delete the link,
     * not its target), so only the parent folder is checked.
     */
    private fun resolveForDelete(path: Any?): File {
        val rel = SafePath.normalize(path) // home itself can't be deleted
        val file = File(home, rel)
        val parent = file.parentFile ?: home
        val canonicalHome = home.canonicalFile
        val canonicalParent = parent.canonicalFile
        if (canonicalParent != canonicalHome && !canonicalParent.path.startsWith(canonicalHome.path + File.separator)) {
            throw SafePath.InvalidPathException("path leaves the Fushicho folder: $path")
        }
        return file
    }
}
