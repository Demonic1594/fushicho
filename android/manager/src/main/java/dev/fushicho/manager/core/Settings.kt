// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

/**
 * The manager's own settings (not patch choices, see [PatchChoices]). Stored in the same
 * SharedPreferences file as the patch choices ([PatchChoiceKeys.PREFS]) under these keys.
 */
object ManagerKeys {
    const val PREFS = PatchChoiceKeys.PREFS
    const val THEME = "theme"
    const val COLORS = "colors"
    const val INSTALLER = "installer"
    const val ASKED_NOTIFICATIONS = "askedNotifications"
    const val NOTIFICATION_ASKS = "notificationAsks"
    const val PLAY_PROTECT_DISMISSED = "playProtectNoteDismissed"
    const val CHECKLIST_SEEN = "permissionChecklistSeen"

    /** Prefix of the saved folder grant (a tree URI) of one Discord package: `pluginTree.<package>`. */
    const val PLUGIN_TREE_PREFIX = "pluginTree."
}

/** Light, dark, or whatever the system uses. */
enum class ThemeChoice(val key: String, val label: String) {
    SYSTEM("system", "Same as the system"),
    LIGHT("light", "Light"),
    DARK("dark", "Dark");

    companion object {
        fun fromKey(key: String?): ThemeChoice = entries.firstOrNull { it.key == key } ?: SYSTEM
    }
}

/** Fushicho's own colours, or the system's Material You colours (Android 12+). */
enum class ColorChoice(val key: String, val label: String) {
    FUSHICHO("fushicho", "Fushicho (phoenix orange)"),
    SYSTEM("system", "System colours (from your wallpaper)");

    companion object {
        fun fromKey(key: String?): ColorChoice = entries.firstOrNull { it.key == key } ?: FUSHICHO

        /** System colours only where Android has them (12+) and the user picked them. */
        fun useSystem(choice: ColorChoice, sdk: Int): Boolean = choice == SYSTEM && Themes.dynamicColors(sdk)
    }
}

/** Which framework theme family to use. Framework views only: no AndroidX. */
enum class BaseTheme { DAY_NIGHT, LIGHT, DARK }

object Themes {
    /** Android 10 (API 29) added Theme.DeviceDefault.DayNight and the system dark theme. */
    const val DAY_NIGHT_SDK = 29

    /** Android 12 (API 31) added the system_accent and system_neutral colour palettes (Material You). */
    const val DYNAMIC_COLOR_SDK = 31

    /**
     * The theme for [choice]. "System" follows the system's dark theme where Android has one
     * (10+); Android 9 has no system-wide dark theme, so it gets the light one.
     */
    fun base(choice: ThemeChoice, sdk: Int): BaseTheme = when (choice) {
        ThemeChoice.LIGHT -> BaseTheme.LIGHT
        ThemeChoice.DARK -> BaseTheme.DARK
        ThemeChoice.SYSTEM -> if (sdk >= DAY_NIGHT_SDK) BaseTheme.DAY_NIGHT else BaseTheme.LIGHT
    }

    /** Whether the screen is dark, given the theme and whether the system is in dark mode now. */
    fun isDark(base: BaseTheme, systemNight: Boolean): Boolean = when (base) {
        BaseTheme.LIGHT -> false
        BaseTheme.DARK -> true
        BaseTheme.DAY_NIGHT -> systemNight
    }

    fun dynamicColors(sdk: Int): Boolean = sdk >= DYNAMIC_COLOR_SDK
}

/** How the patched Discord is installed. */
enum class InstallerChoice(val key: String, val label: String) {
    /** Android's PackageInstaller; the user confirms each install in the system dialog. */
    SYSTEM("system", "Android's installer"),

    /** `pm install-create/-write/-commit` through `su`; no dialog. Only offered when `su` is there. */
    ROOT("root", "Root (su)");

    companion object {
        fun fromKey(key: String?): InstallerChoice = entries.firstOrNull { it.key == key } ?: SYSTEM

        /** The installer to use: root only while it is chosen AND `su` is still on the phone. */
        fun effective(chosen: InstallerChoice, suAvailable: Boolean): InstallerChoice =
            if (chosen == ROOT && suAvailable) ROOT else SYSTEM
    }
}
