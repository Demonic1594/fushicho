// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

/** What the manager shows for one plugin file. */
data class PluginInfo(
    val fileName: String,
    val name: String,
    val version: String?,
    val id: String?,
    val description: String?,
)

/**
 * Reads a plugin's name and version from the start of its file, without running it. Fushicho
 * plugins (docs/plugins.md) call `fushicho.plugins.register({ id, name, version, description, ... })`
 * and usually start with a comment whose first line is "Name — what it does". Tags such as
 * `@name` and `@version` in a leading comment win when present.
 */
object PluginHeader {
    /** Only this much of a file is read for its header. */
    const val READ_LIMIT = 64 * 1024
    const val MAX_FIELD = 80

    fun parse(fileName: String, text: String): PluginInfo {
        val head = text.take(READ_LIMIT)
        val comment = leadingComment(head)
        val tags = comment?.let(::tags).orEmpty()
        val register = registerBlock(head)
        val name = tags["name"] ?: register?.let { field(it, "name") } ?: comment?.let(::titleOf) ?: baseName(fileName)
        val version = tags["version"] ?: register?.let { field(it, "version") }
        val id = tags["id"] ?: register?.let { field(it, "id") }
        val description = tags["description"] ?: register?.let { field(it, "description") }
        return PluginInfo(fileName, clean(name) ?: baseName(fileName), clean(version), clean(id), clean(description))
    }

    /** The text of a `/* ... */` or `//` comment block at the start of the file (after a BOM, blanks and "use strict"). */
    internal fun leadingComment(text: String): String? {
        val s = text.removePrefix("﻿").trimStart()
        if (s.startsWith("/*")) {
            val end = s.indexOf("*/", 2)
            if (end < 0) return null
            return s.substring(2, end).lines().joinToString("\n") { it.trim().removePrefix("*").trim() }.trim()
        }
        if (s.startsWith("//")) {
            return s.lineSequence().takeWhile { it.trim().startsWith("//") }
                .joinToString("\n") { it.trim().removePrefix("//").trim() }.trim()
        }
        return null
    }

    private val TAG = Regex("""^@([A-Za-z]+)\s+(.+)$""")

    private fun tags(comment: String): Map<String, String> =
        comment.lines().mapNotNull { TAG.matchEntire(it.trim()) }
            .associate { it.groupValues[1].lowercase() to it.groupValues[2].trim() }

    /** "Hello — sample plugin" -> "Hello"; null when the first line looks like a sentence, not a title. */
    private fun titleOf(comment: String): String? {
        val first = comment.lineSequence().map { it.trim() }.firstOrNull { it.isNotEmpty() && !it.startsWith("@") } ?: return null
        val cut = Regex("""\s+[—–-]\s+""").find(first) ?: return null
        val title = first.substring(0, cut.range.first).trim()
        return title.takeIf { it.isNotEmpty() && it.length <= MAX_FIELD }
    }

    /** The text after `plugins.register(`, up to a bounded length. */
    private fun registerBlock(text: String): String? {
        val at = Regex("""plugins\s*\.\s*register\s*\(""").find(text) ?: return null
        return text.substring(at.range.last + 1, minOf(text.length, at.range.last + 1 + 16 * 1024))
    }

    /** The first `key: "value"` (or single quotes) in [block]. */
    private fun field(block: String, key: String): String? {
        val m = Regex("""(?:^|[\s,{])["']?$key["']?\s*:\s*(["'])((?:\\.|(?!\1)[^\\\n])*)\1""").find(block) ?: return null
        return unescape(m.groupValues[2])
    }

    /** Quotes and backslashes lose their backslash; \n, \r and \t become spaces; anything else stays as written. */
    private fun unescape(v: String): String = Regex("""\\(.)""").replace(v) { m ->
        when (val c = m.groupValues[1]) {
            "'", "\"", "\\", "/" -> c
            "n", "r", "t" -> " "
            else -> m.value
        }
    }

    private fun clean(v: String?): String? =
        v?.replace(Regex("""[\p{Cntrl}]"""), " ")?.trim()?.take(MAX_FIELD)?.takeIf { it.isNotEmpty() }

    private fun baseName(fileName: String) = fileName.removeSuffix(".js").ifEmpty { fileName }
}

/** File names inside Fushicho's plugins folder. */
object PluginFiles {
    const val EXTENSION = ".js"
    const val MAX_BYTES = 4L * 1024 * 1024

    fun isPlugin(name: String): Boolean = name.endsWith(EXTENSION) && !name.startsWith(".") && name.length > EXTENSION.length

    /**
     * A safe file name for a plugin picked from [displayName] (the picked file's name): letters,
     * digits, `.`, `_` and `-` only, no leading dot, ending in `.js`. Null when nothing usable is left.
     */
    fun safeName(displayName: String?): String? {
        val raw = displayName?.substringAfterLast('/')?.trim().orEmpty()
        val stem = raw.removeSuffix(EXTENSION).removeSuffix(".JS")
            .replace(Regex("[^A-Za-z0-9._-]+"), "-")
            .trim('.', '-', '_')
            .take(64)
        if (stem.isEmpty()) return null
        return stem + EXTENSION
    }

    /** A plugin file must be text: UTF-8 without NUL bytes. */
    fun looksLikeText(bytes: ByteArray): Boolean {
        if (bytes.any { it == 0.toByte() }) return false
        val decoder = Charsets.UTF_8.newDecoder()
        return runCatching { decoder.decode(java.nio.ByteBuffer.wrap(bytes)) }.isSuccess
    }
}

/**
 * Finding Fushicho's folder (`files/fushicho`) inside the folder the user granted through the
 * system picker. The patched Discord's documents provider (LSPatch) shows Discord's data folder;
 * the user may pick that, its `files` folder, or `files/fushicho` itself.
 */
object FushichoFolder {
    const val HOME = "fushicho"
    const val FILES = "files"
    const val PLUGINS = "plugins"
    const val CONFIG = "config.json"
    private const val AUTHORITY_SUFFIX = ".lspatch.documents"

    sealed class Where {
        /** Fushicho's folder is reached from the picked folder by opening these child folders in order. */
        data class Path(val names: List<String>) : Where()

        /** The picked folder is Discord's data folder (or files), but Fushicho hasn't created its folder yet. */
        object NotCreated : Where()

        /** The user picked the plugins folder itself: config.json (one level up) would be out of reach. */
        object PickedPlugins : Where()

        object Unknown : Where()
    }

    /** Folders Android makes in an app's data folder, next to `files`. */
    private val DATA_FOLDERS = setOf("shared_prefs", "databases", "cache", "code_cache")

    /**
     * Where Fushicho's folder is relative to the picked folder, from the names of its children and
     * the picked folder's own name. The children count first: Discord's data folder is shown under
     * the app's label, and the user may have named the patched Discord "fushicho" or "plugins".
     */
    fun locate(pickedName: String?, children: Set<String>): Where = when {
        HOME in children -> Where.Path(listOf(HOME))
        FILES in children -> Where.Path(listOf(FILES, HOME))
        PLUGINS in children && (CONFIG in children || "logs" in children) -> Where.Path(emptyList())
        children.any { it in DATA_FOLDERS } -> Where.NotCreated
        pickedName == PLUGINS && CONFIG !in children -> Where.PickedPlugins
        pickedName == HOME -> Where.Path(emptyList())
        pickedName == FILES -> Where.NotCreated
        else -> Where.Unknown
    }

    /** The authority of a patched app's documents provider. */
    fun authorityFor(packageName: String) = packageName + AUTHORITY_SUFFIX

    /** The package whose documents provider [authority] is, or null if it isn't one. */
    fun packageOf(authority: String?): String? =
        authority?.takeIf { it.endsWith(AUTHORITY_SUFFIX) }?.removeSuffix(AUTHORITY_SUFFIX)?.takeIf { it.isNotEmpty() }
}
