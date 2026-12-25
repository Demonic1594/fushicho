package dev.fushicho.loader.io

import dev.fushicho.loader.logic.FontPlan
import dev.fushicho.loader.logic.SafePath
import java.io.File
import java.io.IOException
import java.security.MessageDigest

/** Downloads fonts into `fonts/`, for the core: its own file access only moves text. */
class FontFiles(private val fs: HomeFs, private val fetch: (url: String, limit: Long, into: File) -> Unit) {
    /**
     * Saves what [url] serves as [path] and returns its size, its SHA-256 and the weights it has
     * (`min` and `max`). It must be a font and, unless [sha256] is null, exactly that one. What was
     * there before stays when this throws.
     */
    fun download(url: Any?, path: Any?, sha256: Any?): Map<String, Any?> {
        if (url !is String || !url.startsWith("https://")) throw IllegalArgumentException("a font's address starts with https://")
        val rel = SafePath.normalize(path)
        if (!FontPlan.isFontFile(rel)) throw IllegalArgumentException("not a place for a font: $rel")
        val target = fs.resolve(rel)
        val folder = File(fs.home, "fonts")
        if (!folder.isDirectory && !folder.mkdirs()) throw IOException("cannot create folder $folder")
        // Named like AtomicFiles' own, so that the start removes it if Discord ends in between.
        val tmp = File.createTempFile(".font.", ".tmp", folder)
        try {
            fetch(url, MAX_BYTES, tmp)
            val bytes = tmp.readBytes()
            if (MAGIC.none { bytes.size > 12 && bytes.copyOf(4).contentEquals(it) }) throw IOException("what this address serves is not a font (.ttf or .otf)")
            val sum = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }
            if (sha256 != null && sum != sha256) throw IOException("this address serves another file than the one in the list")
            AtomicFiles.write(target, bytes)
            val weights = FontPlan.weightsOf(bytes)
            return linkedMapOf("size" to bytes.size, "sha256" to sum, "min" to weights.first, "max" to weights.last)
        } finally {
            tmp.delete()
        }
    }

    private companion object {
        /** Fonts for Chinese, Japanese and Korean are this big. */
        const val MAX_BYTES = 24 * 1024 * 1024L

        /** How a font file starts: TrueType, OpenType, Apple's TrueType. */
        val MAGIC = listOf(byteArrayOf(0, 1, 0, 0), "OTTO".toByteArray(), "true".toByteArray())
    }
}
