// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

/**
 * What the user chose for the next patch run. Saved by the manager's screens in the
 * SharedPreferences file [PatchChoiceKeys.PREFS] under the keys in [PatchChoiceKeys], and read
 * by the patch pipeline. This file is the contract between the two: the screens never build
 * patch options themselves, and the pipeline never reads preferences directly.
 */
data class PatchChoices(
    /** LSPatch signature spoofing (recommended). */
    val sigBypass: Boolean = true,
    /** Show Discord's private folder in the system Files app (plugins without root). */
    val filesAccess: Boolean = false,
    /** Launcher name of the patched app; null keeps Discord's own name. */
    val appName: String? = null,
    /** Experimental: install as a separate app next to the official Discord. */
    val besideOfficial: Boolean = false,
    /** Package name used when [besideOfficial] is on. */
    val separatePackage: String = DEFAULT_SEPARATE_PACKAGE,
    /** Keep the patched APKs after a successful install (for export or reinstall). */
    val keepPatchedApks: Boolean = false,
) {
    companion object {
        const val DEFAULT_SEPARATE_PACKAGE = "dev.fushicho.discord"
        const val MAX_APP_NAME = 30

        /** Null when [name] is a usable package name for the separate app, otherwise why not. */
        fun packageProblem(name: String): String? {
            if (name.length > 100) return "The package name is too long."
            val parts = name.split('.')
            if (parts.size < 2) return "The package name needs at least two parts, like dev.fushicho.discord."
            val part = Regex("^[a-zA-Z][a-zA-Z0-9_]*$")
            if (parts.any { !part.matches(it) }) {
                return "Each part must start with a letter and use only letters, digits and _."
            }
            if (name in Fushicho.DISCORD_PACKAGES) return "That is the official Discord's package name."
            if (name == Fushicho.LOADER_PACKAGE || name.startsWith("dev.fushicho.manager")) {
                return "That name belongs to Fushicho itself."
            }
            return null
        }

        /** The trimmed name, or null to keep Discord's own name (blank input). */
        fun cleanAppName(name: String?): String? =
            name?.trim()?.replace(Regex("\\s+"), " ")?.take(MAX_APP_NAME)?.takeIf { it.isNotEmpty() }
    }
}

/** SharedPreferences file and keys for [PatchChoices]. */
object PatchChoiceKeys {
    const val PREFS = "options"
    const val SIG_BYPASS = "sigBypass"
    const val FILES_ACCESS = "filesAccess"
    const val APP_NAME = "appName"
    const val BESIDE_OFFICIAL = "besideOfficial"
    const val SEPARATE_PACKAGE = "separatePackage"
    const val KEEP_PATCHED_APKS = "keepPatchedApks"
}
