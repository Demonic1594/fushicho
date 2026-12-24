// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import dev.fushicho.manager.ui.CardTone
import dev.fushicho.manager.ui.Icon
import dev.fushicho.manager.ui.IconDrawable
import dev.fushicho.manager.ui.Radius
import dev.fushicho.manager.ui.ScreenActivity
import dev.fushicho.manager.ui.Space
import dev.fushicho.manager.ui.Type

/** Common problems and their fixes (a short version of docs/install.md), as expandable cards. */
class HelpActivity : ScreenActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val column = setScreen("Help", back = true)
        ui.body(column, "Tap a problem to see the fix.", secondary = true, top = 0)
        ui.section(column, "Common problems")
        val open = savedInstanceState?.getIntArray(KEY_OPEN)?.toSet().orEmpty()
        TOPICS.forEachIndexed { i, (question, answer) -> topic(column, i, question, answer, i in open) }
        ui.banner(column, dev.fushicho.manager.core.Tone.NEUTRAL, "The full guide",
            "docs/install.md in Fushicho's source: github.com/Demonic1594/fushicho")
    }

    private val expanded = mutableSetOf<Int>()

    private fun topic(column: LinearLayout, index: Int, question: String, answer: String, startOpen: Boolean) {
        val card = ui.card(column, CardTone.SURFACE, paddingDp = 0, bottom = Space.S)
        val head = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = dp(56)
            setPadding(dp(Space.L), dp(Space.M), dp(Space.M), dp(Space.M))
        }
        val q = ui.text(question, Type.TITLE_SMALL)
        head.addView(q, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val chevron = ui.icon(Icon.CHEVRON_DOWN, ui.c.onSurfaceVariant, 24)
        head.addView(chevron, LinearLayout.LayoutParams(dp(24), dp(24)).apply { marginStart = dp(Space.M) })
        card.addView(head)
        val a = ui.text(answer, Type.BODY, ui.c.onSurfaceVariant).apply {
            setPadding(dp(Space.L), 0, dp(Space.L), dp(Space.L))
        }
        card.addView(a)
        fun show(open: Boolean) {
            a.visibility = if (open) View.VISIBLE else View.GONE
            (chevron.drawable as? IconDrawable)?.let { chevron.setImageDrawable(IconDrawable(if (open) Icon.CHEVRON_UP else Icon.CHEVRON_DOWN, it.color, dp(24))) }
            head.contentDescription = question + if (open) ", expanded" else ", collapsed"
            if (open) expanded.add(index) else expanded.remove(index)
        }
        show(startOpen)
        ui.clickable(head, Radius.LARGE) { show(a.visibility != View.VISIBLE) }
        head.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
        q.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putIntArray(KEY_OPEN, expanded.toIntArray())
    }

    private companion object {
        const val KEY_OPEN = "open"
        val TOPICS = listOf(
            "The install fails with \"signed with a different key\"" to
                "Android only replaces an app with one signed by the same key. The manager uninstalls the old Discord " +
                "first when it has to, and asks before it does. If you said no, tap Install on the home screen's \"Patched " +
                "Discord is ready\" card to try again. Uninstalling the manager (or clearing its data) loses its key: the patched Discord " +
                "then has to be uninstalled before the next install, unless you saved the key with Settings › Back up " +
                "signing key and restore it with Settings › Restore signing key.",
            "Play Protect blocks or warns about Discord" to
                "Play Protect hasn't seen an app signed on your phone before. Tap \"More details\", then \"Install anyway\". " +
                "The manager doesn't turn Play Protect off.",
            "Android blocks the app because it can't confirm who made it" to
                "In some countries Android only installs apps from developers that Google has verified. The patched Discord is " +
                "signed with a key made on your phone, so it isn't one of them. Android has a way to allow such apps: turn on the " +
                "developer options and look there for apps from unverified developers. It asks for a restart and a day's " +
                "wait. The patched Discord stays ready in the manager meanwhile. Installing from a computer with adb isn't checked this way.",
            "The switch for installing apps can't be turned on" to
                "Something on the phone blocks it: Android's Advanced Protection, Samsung's Auto Blocker, a work profile or " +
                "parental controls. It is also locked during a phone call. Advanced Protection also stops later updates of the patched Discord.",
            "Patching stops or the manager closes" to
                "Patching needs free storage: about three times the size of Discord, plus 200 MB, and more with an app name " +
                "or as a separate app. Clear work files in Settings, free up space and try again. If it stops when you switch " +
                "apps, allow notifications and turn off battery optimisation for the manager (Settings › Permissions).",
            "The Play Store wants to update Discord" to
                "It can't update the patched app. Turn off auto-update on Discord's Play Store page (⋮ › Enable auto " +
                "update). For a new Discord version, patch its APK files with \"Use APK files\" on the home screen (you stay logged in), or " +
                "uninstall, install the new official version and patch again.",
            "Discord crashes or won't start after adding a plugin" to
                "After two failed starts in a row Fushicho starts once in safe mode, without plugins. Delete the plugin on " +
                "the Plugins screen, or turn safe mode on there, then open Discord. If that doesn't help, uninstall the " +
                "patched Discord and install the official one.",
            "The Plugins screen says files access is off" to
                "On the home screen tap Patch again (or Update loader), turn on \"Show Discord's files in the Files app\" " +
                "on the Patch options screen and install. Discord is updated in place, so you stay logged in. Only grant " +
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
                "The Logs tab has a log of every patch and install attempt (share the newest one). Fushicho's " +
                "own logs from inside Discord are under Settings › Share a Fushicho log from Discord. Logs can contain " +
                "your user ID and server names.",
        )
    }
}
