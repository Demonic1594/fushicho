package dev.fushicho.loader.logic

/**
 * Which JavaScript bundle Discord is loading (docs/architecture.md section 2, `discord.bundle`).
 *
 * Discord can update its JavaScript "over the air" (OTA), without an APK update, so its version
 * alone doesn't say which bundle runs. The identity is, in this order: the OTA commit when the
 * loader could read it; for a bundle loaded from a file, the file's size and modification time;
 * for the APK's own bundle (loaded from its assets), the asset's name, since the APK version
 * already pins it. Caches that depend on Discord's modules key on [key] as well as the version.
 */
object BundleIdentity {
    const val FILE = "file"
    const val ASSETS = "assets"

    data class Bundle(
        /** [FILE] or [ASSETS]. */
        val source: String,
        /** The file path, or the asset URL as React Native got it (`assets://index.android.bundle`). */
        val location: String,
        /** File size in bytes, null for assets or when the file can't be read. */
        val size: Long?,
        /** File modification time (ms), null for assets or when unknown. */
        val modified: Long?,
        /** Discord's OTA commit, null when unknown. */
        val commit: String?,
    )

    /** Keeps a commit short and plain: letters, digits, `.`, `_` and `-`, at most 80; anything else gives null. */
    fun cleanCommit(commit: String?): String? {
        val c = commit?.trim() ?: return null
        if (c.isEmpty() || c.length > 80) return null
        return if (c.all { it.isLetterOrDigit() && it.code < 128 || it == '.' || it == '_' || it == '-' }) c else null
    }

    /**
     * The cache key: `ota:<commit>`, `file:<size>:<modified>` or `apk:<asset name>`; null when
     * nothing identifies the bundle (a file whose size can't be read).
     */
    fun key(b: Bundle): String? {
        cleanCommit(b.commit)?.let { return "ota:$it" }
        return when (b.source) {
            FILE -> if (b.size != null && b.modified != null) "file:${b.size}:${b.modified}" else null
            ASSETS -> "apk:" + b.location.removePrefix("assets://").ifEmpty { "?" }
            else -> null
        }
    }

    /** The payload's `discord.bundle` object. */
    fun payload(b: Bundle): Map<String, Any?> = linkedMapOf(
        "key" to key(b),
        "source" to b.source,
        "path" to b.location,
        "size" to b.size,
        "modified" to b.modified,
        "commit" to cleanCommit(b.commit),
    )

    /**
     * `bundle: file /data/.../index.android.bundle, 41234567 bytes, modified 1765000000000, OTA
     * commit unknown (no updater found); key file:41234567:1765000000000`.
     */
    fun logLine(b: Bundle, commitNote: String?): String {
        val sb = StringBuilder("bundle: ").append(b.source).append(' ').append(b.location)
        if (b.source == FILE) {
            sb.append(", ").append(b.size?.let { "$it bytes" } ?: "size unknown")
            sb.append(", modified ").append(b.modified ?: "?")
        }
        val commit = cleanCommit(b.commit)
        sb.append(", OTA commit ").append(commit ?: ("unknown" + (commitNote?.let { " ($it)" } ?: "")))
        sb.append("; key ").append(key(b) ?: "none (the cache keys on Discord's version only)")
        return sb.toString()
    }
}
