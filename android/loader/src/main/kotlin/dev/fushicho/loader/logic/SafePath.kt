package dev.fushicho.loader.logic

/**
 * Validates paths that JS sends through the bridge. Every path is relative to `home`.
 *
 * Rejected: null, absolute paths, any `..` segment, backslashes, NUL/control characters,
 * overlong paths or segments. `.` and empty segments (`a//b`, `./a`) are dropped.
 * Unicode names are allowed. The result uses `/` and has no leading/trailing slash.
 * An empty result (the home folder itself) is only allowed when [allowRoot] is true.
 */
object SafePath {
    const val MAX_LENGTH = 1024
    const val MAX_SEGMENT_BYTES = 255

    class InvalidPathException(message: String) : IllegalArgumentException(message)

    fun normalize(raw: Any?, allowRoot: Boolean = false): String {
        if (raw !is String) throw InvalidPathException("path must be a string")
        if (raw.length > MAX_LENGTH) throw InvalidPathException("path is too long")
        for (ch in raw) {
            if (ch < ' ' || ch == '\u007f') throw InvalidPathException("path contains control characters")
            if (ch == '\\') throw InvalidPathException("path must use '/' as separator")
        }
        if (raw.startsWith("/")) throw InvalidPathException("absolute paths are not allowed: $raw")

        val segments = ArrayList<String>()
        for (segment in raw.split('/')) {
            when (segment) {
                "", "." -> continue
                ".." -> throw InvalidPathException("'..' is not allowed: $raw")
            }
            if (segment.toByteArray(Charsets.UTF_8).size > MAX_SEGMENT_BYTES) {
                throw InvalidPathException("path segment is too long")
            }
            segments += segment
        }
        val result = segments.joinToString("/")
        if (result.isEmpty() && !allowRoot) throw InvalidPathException("path is empty")
        return result
    }
}
