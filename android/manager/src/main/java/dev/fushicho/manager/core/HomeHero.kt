// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

/** The main action at the top of the home screen. */
enum class HeroKind {
    /** Patching or installing now. */
    WORKING,
    /** A patched Discord waits to be installed. */
    INSTALL_READY,
    /** No Discord to patch: get it from the Play Store (or use APK files). */
    GET_DISCORD,
    /** Patch the Discord on the phone for the first time. */
    INSTALL,
    /** Make the separate copy beside the official Discord. */
    INSTALL_SEPARATE,
    /** Fushicho is installed and the manager has a newer loader. */
    UPDATE_LOADER,
    /** Fushicho is installed and up to date. */
    UP_TO_DATE,
    /** Fushicho or another mod is installed with another key: reinstalling needs an uninstall. */
    REINSTALL,
}

data class Hero(
    val kind: HeroKind,
    val title: String,
    /** What will happen, in one line. */
    val line: String,
    /** The main button, or null (while working). */
    val action: String?,
)

/** Chooses the home screen's main action. Pure, unit-tested. */
object HomeHero {
    /**
     * [official]: the first installed of Discord's own packages (null if none). [target]: what the
     * next run installs to: the official one, or the separate copy when [beside] (null while it
     * isn't installed). [pendingPackage]: the package a patched, not yet installed Discord is for.
     */
    fun decide(
        busy: Boolean,
        pendingPackage: String?,
        official: InstalledDiscord?,
        target: InstalledDiscord?,
        targetState: DiscordState,
        beside: Boolean,
        separatePackage: String,
        bundledLoader: LoaderBuild?,
    ): Hero {
        if (busy) return Hero(HeroKind.WORKING, "Working…", "The steps below show what the manager is doing.", null)
        if (pendingPackage != null) {
            return Hero(HeroKind.INSTALL_READY, "Patched Discord is ready",
                "Install the Discord the last run patched ($pendingPackage).", "Install")
        }
        if (official == null && target == null) {
            return Hero(HeroKind.GET_DISCORD, "Get Discord first",
                "Install Discord from the Play Store, then come back. Or patch Discord's APK files.", "Get Discord")
        }
        val version = (target ?: official)?.versionName ?: "?"
        if (beside && target == null) {
            return Hero(HeroKind.INSTALL_SEPARATE, "Install beside Discord",
                "Makes a second, patched Discord ($separatePackage). The official app stays. Experimental.", "Install Fushicho")
        }
        return when (targetState) {
            DiscordState.FUSHICHO_OURS -> when (Versions.loaderUpdate(target?.embeddedLoader, bundledLoader)) {
                LoaderUpdate.UPDATE_AVAILABLE -> Hero(HeroKind.UPDATE_LOADER, "Update available",
                    "Updates the loader to ${bundledLoader?.version ?: "?"} in place. You stay logged in.", "Update loader")
                LoaderUpdate.OTHER_BUILD -> Hero(HeroKind.UPDATE_LOADER, "Update available",
                    "Puts this manager's build of loader ${bundledLoader?.version ?: "?"} into Discord, in place. You stay logged in.",
                    "Update loader")
                else -> Hero(HeroKind.UP_TO_DATE, "Fushicho is installed",
                    "Discord $version with loader ${target?.embeddedLoaderVersion ?: "?"}. Nothing to update.", "Open Discord")
            }
            DiscordState.FUSHICHO_OTHER_KEY, DiscordState.OTHER_PATCH -> Hero(HeroKind.REINSTALL, "Reinstall Fushicho",
                "This Discord was patched with another key, so it is uninstalled first. You'll log in again.", "Install Fushicho")
            DiscordState.OFFICIAL, DiscordState.NOT_INSTALLED -> if (beside) {
                Hero(HeroKind.INSTALL_SEPARATE, "Install beside Discord",
                    "Makes a second, patched Discord ($separatePackage). The official app stays. Experimental.", "Install Fushicho")
            } else {
                Hero(HeroKind.INSTALL, "Install Fushicho",
                    "Patches Discord $version and installs it. The official app is replaced; you'll log in again.", "Install Fushicho")
            }
        }
    }
}
