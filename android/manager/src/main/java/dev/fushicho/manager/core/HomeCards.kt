// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

/** One Discord app on the home screen. */
data class DiscordCard(
    val packageName: String,
    val title: String,
    val versionLine: String,
    val stateLine: String,
    /** A short highlight next to the title ("Update available"), or null. */
    val badge: String?,
    /** Label of the main button (patch or update), or null when this card has none. */
    val primary: String?,
    val canOpen: Boolean,
    val canUninstall: Boolean,
    /** True for the separate app installed beside the official Discord. */
    val separate: Boolean,
)

/** Decisions for the home screen's Discord cards. Pure, unit-tested. */
object HomeCards {
    /**
     * The packages to show a card for, in order: the official channels, then the separate app.
     * [installed] says which packages are on the phone.
     */
    fun packages(separatePackage: String?, installed: (String) -> Boolean): List<String> {
        val all = Fushicho.DISCORD_PACKAGES + listOfNotNull(separatePackage?.takeIf { it !in Fushicho.DISCORD_PACKAGES })
        return all.filter(installed)
    }

    fun title(packageName: String, separate: Boolean, label: String?): String = when {
        separate -> label?.takeIf { it.isNotBlank() }?.let { "$it (separate app)" } ?: "Separate Discord"
        packageName == "com.discord" -> "Discord"
        packageName == "com.discord.beta" -> "Discord Beta"
        packageName == "com.discord.alpha" -> "Discord Alpha"
        else -> label ?: packageName
    }

    /**
     * The card of one installed app. [patchSource] is true for the Discord that "Install Fushicho"
     * patches (the first installed of com.discord, .beta, .alpha); the separate app's card offers to
     * patch again into the separate app.
     */
    fun card(
        installed: InstalledDiscord,
        state: DiscordState,
        bundledLoader: LoaderBuild?,
        patchSource: Boolean,
        separate: Boolean,
        label: String?,
    ): DiscordCard {
        val update = Versions.loaderUpdate(installed.embeddedLoader, bundledLoader)
        val ours = state == DiscordState.FUSHICHO_OURS
        val primary = when {
            !patchSource && !separate -> null
            ours && update.offered -> "Update loader"
            ours -> "Patch again"
            separate -> "Patch again"
            else -> "Install Fushicho"
        }
        val badge = when {
            state != DiscordState.OFFICIAL && update.offered -> "Update available"
            state == DiscordState.FUSHICHO_OURS || state == DiscordState.FUSHICHO_OTHER_KEY -> "Fushicho"
            state == DiscordState.OTHER_PATCH -> "Other mod"
            else -> null
        }
        val loader = installed.embeddedLoaderVersion
        val stateLine = when {
            separate && state == DiscordState.FUSHICHO_OURS ->
                "Fushicho loader ${loader ?: "?"}, installed beside the official app. Updates keep its login."
            else -> StatusText.stateLine(state, loader)
        }
        return DiscordCard(
            packageName = installed.packageName,
            title = title(installed.packageName, separate, label),
            versionLine = "${installed.versionName ?: "?"} (${installed.versionCode}) · ${installed.packageName}",
            stateLine = stateLine,
            badge = badge,
            primary = primary,
            canOpen = true,
            // The official app is removed from the Play Store or Android's settings, not from here.
            canUninstall = state != DiscordState.OFFICIAL,
            separate = separate,
        )
    }

    /** "Loader in this manager: 1.2.0 (update available)". */
    fun loaderLine(bundled: LoaderBuild?, installedLoader: LoaderBuild?): String {
        val suffix = when (Versions.loaderUpdate(installedLoader, bundled)) {
            LoaderUpdate.UPDATE_AVAILABLE -> " (update available)"
            LoaderUpdate.OTHER_BUILD -> " (update available: another build of the same version)"
            LoaderUpdate.INSTALLED_IS_NEWER -> " (Discord has a newer loader)"
            else -> ""
        }
        return "Loader in this manager: ${bundled?.version ?: "missing"}$suffix"
    }
}

/** Name of the folder that one export of patched APKs goes into. */
object ExportNames {
    /** "fushicho-patched-20261215-164333" from a local date-time in pieces. */
    fun folder(year: Int, month: Int, day: Int, hour: Int, minute: Int, second: Int): String =
        "fushicho-patched-%04d%02d%02d-%02d%02d%02d".format(java.util.Locale.ROOT, year, month, day, hour, minute, second)
}
