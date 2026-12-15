// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.os.Bundle
import dev.fushicho.manager.ui.ScreenActivity

/** Common problems and their fixes (a short version of docs/install.md). */
class HelpActivity : ScreenActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val column = setScreen("Help", up = true)
        for ((question, answer) in TOPICS) {
            val c = card(column)
            title(c, question, 16f)
            body(c, answer, secondary = true)
        }
        body(column, "The full guide is docs/install.md in Fushicho's source: github.com/Demonic1594/fushicho", secondary = true, size = 13f)
    }

    private companion object {
        val TOPICS = listOf(
            "The install fails with \"signed with a different key\"" to
                "Android only replaces an app with one signed by the same key. The manager uninstalls the old Discord " +
                "first when it has to, and asks before it does. If you said no, tap Install under \"Patched Discord is " +
                "ready\" to try again. Uninstalling the manager (or clearing its data) loses its key: the patched Discord " +
                "then has to be uninstalled before the next install.",
            "Play Protect blocks or warns about Discord" to
                "Play Protect hasn't seen an app signed on your phone before. Tap \"More details\", then \"Install anyway\". " +
                "The manager doesn't turn Play Protect off.",
            "Patching stops or the manager closes" to
                "Patching needs free storage: about five times the size of Discord, plus 200 MB. Clear work files in " +
                "Settings, free up space and try again. If it stops when you switch apps, allow notifications and turn off " +
                "battery optimisation for the manager (Settings › Permissions).",
            "The Play Store wants to update Discord" to
                "It can't update the patched app. Turn off auto-update on Discord's Play Store page (⋮ › Enable auto " +
                "update). For a new Discord version, patch its APK files with \"Use APK files…\" (you stay logged in), or " +
                "uninstall, install the new official version and patch again.",
            "Discord crashes or won't start after adding a plugin" to
                "After two failed starts in a row Fushicho starts once in safe mode, without plugins. Delete the plugin on " +
                "the Plugins screen, or turn safe mode on there, then open Discord. If that doesn't help, uninstall the " +
                "patched Discord and install the official one.",
            "The Plugins screen says files access is off" to
                "On the home screen tap Patch again (or Update loader), turn on \"Show Discord's files in the Files app\" " +
                "in the patch options and install. Discord is updated in place, so you stay logged in. Only grant " +
                "Discord's folder to apps you trust: plugins run with full access to your account.",
            "Notifications or Google sign-in don't work in the separate app" to
                "The separate app (installed beside the official Discord) has its own package name, and push " +
                "notifications and Google sign-in are tied to Discord's own one. Log in with email and password, or " +
                "patch the official Discord instead.",
            "Discord opens but Fushicho isn't there" to
                "Check that Discord's Phoenix app is off: Fushicho only works in the React Native app. In Discord's " +
                "settings, search for Phoenix and choose Switch Back. Otherwise, look at loader.log (Settings › Share a " +
                "Fushicho log from Discord): if Fushicho's folder has no logs folder after opening Discord, it didn't start.",
            "Reporting a problem" to
                "Settings › Install logs has a log of every patch and install attempt (share the newest one). Fushicho's " +
                "own logs from inside Discord are under Settings › Share a Fushicho log from Discord. Logs can contain " +
                "your user ID and server names.",
        )
    }
}
