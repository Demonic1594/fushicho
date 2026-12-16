// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.util.Locale

/**
 * Export and import of the manager's own settings as a small JSON file (Settings › Export /
 * Import manager settings): the theme, colours, installer, the Play Protect hint and the patch
 * options. The signing key is never part of it (it has its own password-protected backup,
 * [KeyBackup]), and neither is anything that only holds on this phone: folder grants for plugins,
 * whether the permission checklist or the notification question was already shown.
 *
 * ```
 * {
 *   "format": "fushicho-manager-settings",
 *   "version": 1,
 *   "settings": { "theme": "dark", "sigBypass": true, "appName": null, ... }
 * }
 * ```
 *
 * Import takes only the keys listed here, each with its own type and the same checks the screens
 * use; anything else is skipped and named, never guessed.
 */
object SettingsBackup {
    const val FORMAT = "fushicho-manager-settings"
    const val VERSION = 1
    const val MIME_TYPE = "application/json"
    const val MAX_FILE_BYTES = 64 * 1024

    class Invalid(message: String) : Exception(message)

    /** What an import would set. A null value removes the key (only [PatchChoiceKeys.APP_NAME]: Discord's own name). */
    class Imported(val values: Map<String, Any?>, val skipped: List<String>)

    private val BOOLEANS = listOf(
        ManagerKeys.PLAY_PROTECT_DISMISSED,
        PatchChoiceKeys.SIG_BYPASS,
        PatchChoiceKeys.FILES_ACCESS,
        PatchChoiceKeys.BESIDE_OFFICIAL,
        PatchChoiceKeys.KEEP_PATCHED_APKS,
    )

    /** String settings and whether a value is acceptable. */
    private val STRINGS: Map<String, (String) -> Boolean> = linkedMapOf(
        ManagerKeys.THEME to { v -> ThemeChoice.entries.any { it.key == v } },
        ManagerKeys.COLORS to { v -> ColorChoice.entries.any { it.key == v } },
        ManagerKeys.INSTALLER to { v -> InstallerChoice.entries.any { it.key == v } },
        PatchChoiceKeys.APP_NAME to { v -> PatchChoices.cleanAppName(v) == v },
        PatchChoiceKeys.SEPARATE_PACKAGE to { v -> PatchChoices.packageProblem(v) == null },
    )

    /** Every key a settings file may hold, in the order they are written. */
    val KEYS: List<String> = STRINGS.keys.toList() + BOOLEANS

    /** The name the settings screens use for [key], for the import question. */
    fun label(key: String): String = when (key) {
        ManagerKeys.THEME -> "Theme"
        ManagerKeys.COLORS -> "Colours"
        ManagerKeys.INSTALLER -> "Installer"
        ManagerKeys.PLAY_PROTECT_DISMISSED -> "Play Protect hint"
        PatchChoiceKeys.SIG_BYPASS -> "Signature spoofing"
        PatchChoiceKeys.FILES_ACCESS -> "Files access"
        PatchChoiceKeys.APP_NAME -> "App name"
        PatchChoiceKeys.BESIDE_OFFICIAL -> "Install beside the official Discord"
        PatchChoiceKeys.SEPARATE_PACKAGE -> "Separate app's package name"
        PatchChoiceKeys.KEEP_PATCHED_APKS -> "Keep patched APKs"
        else -> key
    }

    /** "fushicho-manager-settings-2026-12-16.json" */
    fun fileName(year: Int, month: Int, day: Int): String =
        "fushicho-manager-settings-%04d-%02d-%02d.json".format(Locale.ROOT, year, month, day)

    /**
     * The settings file for [prefs] (SharedPreferences.getAll()). Only listed keys with valid
     * values are written; an unset app name is written as null (Discord's own name).
     */
    fun export(prefs: Map<String, *>): String {
        val lines = ArrayList<String>()
        for ((key, valid) in STRINGS) {
            val v = prefs[key]
            when {
                v is String && valid(v) -> lines += "    ${quote(key)}: ${quote(v)}"
                key == PatchChoiceKeys.APP_NAME && v == null -> lines += "    ${quote(key)}: null"
            }
        }
        for (key in BOOLEANS) {
            val v = prefs[key]
            if (v is Boolean) lines += "    ${quote(key)}: $v"
        }
        val body = if (lines.isEmpty()) "{}" else "{\n" + lines.joinToString(",\n") + "\n  }"
        return "{\n  \"format\": ${quote(FORMAT)},\n  \"version\": $VERSION,\n  \"settings\": $body\n}\n"
    }

    /** Reads a settings file. Throws [Invalid] when it isn't one this manager can read. */
    fun parse(text: String): Imported {
        val top = try {
            ConfigJson.members(text)
        } catch (e: ConfigJson.Invalid) {
            throw Invalid("This isn't a Fushicho Manager settings file (it isn't valid JSON).")
        }
        fun raw(key: String) = top.lastOrNull { it.key == key }?.let { text.substring(it.start, it.end) }
        val format = raw("format")?.let { runCatching { ConfigJson.stringValue(it) }.getOrNull() }
        if (format != FORMAT) throw Invalid("This isn't a Fushicho Manager settings file.")
        val version = raw("version")?.toIntOrNull() ?: throw Invalid("The settings file has no version.")
        if (version > VERSION) {
            throw Invalid("This settings file was made by a newer Fushicho Manager (format $version). Update the manager, then try again.")
        }
        if (version < 1) throw Invalid("The settings file has an unknown version ($version).")
        val settingsText = raw("settings") ?: throw Invalid("The settings file has no settings in it.")
        val members = try {
            ConfigJson.members(settingsText)
        } catch (e: ConfigJson.Invalid) {
            throw Invalid("The settings in this file aren't a JSON object.")
        }

        val values = LinkedHashMap<String, Any?>()
        val skipped = ArrayList<String>()
        // With a key given twice, the last one counts (as in JSON.parse).
        val last = LinkedHashMap<String, String>()
        for (m in members) last[m.key] = settingsText.substring(m.start, m.end)
        for ((key, value) in last) {
            val accepted: Any? = when {
                key in BOOLEANS -> when (value) {
                    "true" -> true
                    "false" -> false
                    else -> NOT_ACCEPTED
                }
                key == PatchChoiceKeys.APP_NAME && value == "null" -> null
                key in STRINGS -> {
                    val s = runCatching { ConfigJson.stringValue(value) }.getOrNull()
                    if (s != null && STRINGS.getValue(key)(s)) s else NOT_ACCEPTED
                }
                else -> NOT_ACCEPTED
            }
            if (accepted === NOT_ACCEPTED) skipped += key else values[key] = accepted
        }
        return Imported(values, skipped)
    }

    private val NOT_ACCEPTED = Any()

    private fun quote(s: String): String {
        val sb = StringBuilder("\"")
        for (c in s) {
            when {
                c == '"' -> sb.append("\\\"")
                c == '\\' -> sb.append("\\\\")
                c == '\n' -> sb.append("\\n")
                c == '\r' -> sb.append("\\r")
                c == '\t' -> sb.append("\\t")
                c < ' ' || c == ' ' || c == ' ' -> sb.append("\\u%04x".format(Locale.ROOT, c.code))
                else -> sb.append(c)
            }
        }
        return sb.append('"').toString()
    }
}
