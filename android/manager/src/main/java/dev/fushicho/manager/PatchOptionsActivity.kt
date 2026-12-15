// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.os.Bundle
import android.text.InputFilter
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import dev.fushicho.manager.core.PatchChoiceKeys
import dev.fushicho.manager.core.PatchChoices
import dev.fushicho.manager.core.Tone
import dev.fushicho.manager.ui.ButtonStyle
import dev.fushicho.manager.ui.CardTone
import dev.fushicho.manager.ui.Design
import dev.fushicho.manager.ui.Icon
import dev.fushicho.manager.ui.Radius
import dev.fushicho.manager.ui.ScreenActivity
import dev.fushicho.manager.ui.Space
import dev.fushicho.manager.ui.Type

/**
 * The patch options, shown before every run (see [PatchChoices]) as a full screen with grouped,
 * explained choices. Continue saves them ([PatchChoiceKeys]) and returns RESULT_OK; the home
 * screen then goes on with the run. Not exported: only the manager opens it.
 */
class PatchOptionsActivity : ScreenActivity() {
    private val prefs by lazy { getSharedPreferences(PatchChoiceKeys.PREFS, MODE_PRIVATE) }
    private lateinit var appName: Design.Field
    private lateinit var packageField: Design.Field
    private lateinit var packageBox: LinearLayout
    private lateinit var replaceCard: LinearLayout
    private lateinit var besideCard: LinearLayout
    private lateinit var sig: Switch
    private lateinit var files: Switch
    private lateinit var keep: Switch
    private var beside = false

    /** The files access warning is open: the switch is on but the user hasn't confirmed it yet. */
    private var filesWarningOpen = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        beside = savedInstanceState?.getBoolean(KEY_BESIDE)
            ?: if (intent.hasExtra(EXTRA_BESIDE)) intent.getBooleanExtra(EXTRA_BESIDE, false)
            else prefs.getBoolean(PatchChoiceKeys.BESIDE_OFFICIAL, false)
        val forFiles = intent.getBooleanExtra(EXTRA_FOR_FILES, false)

        val footer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(ui.c.surfaceHigh)
            setPadding(dp(Space.L), dp(Space.M), dp(Space.L), dp(Space.M))
        }
        val column = setScreen("Patch options", back = true, footer = footer)
        ui.buttons(footer,
            ui.button("Cancel", ButtonStyle.TEXT) { finish() },
            ui.button(if (forFiles) "Choose files" else "Continue", ButtonStyle.PRIMARY, if (forFiles) Icon.FILE else null) { save() },
            top = 0, alignEnd = true)

        ui.body(column, "These apply to this install and are remembered for the next one.", secondary = true, top = 0)
            .setPadding(dp(Space.XS), 0, dp(Space.XS), 0)

        // -------- where
        ui.section(column, "Where to install")
        replaceCard = choiceCard(column, Icon.UPDATE, "Replace the official Discord", "Recommended",
            listOf(
                true to "Notifications and Google sign-in keep working",
                true to "Later updates keep your login",
                false to "The official app is uninstalled first: you log in again once",
            )) { setBeside(false) }
        besideCard = choiceCard(column, Icon.ADD, "Beside the official Discord", "Experimental",
            listOf(
                true to "The official Discord stays installed and untouched",
                false to "Push notifications and Google sign-in may not work (they are tied to Discord's own package name)",
                false to "Its own login, plugins and settings",
            )) { setBeside(true) }
        packageBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        ui.add(column, packageBox)
        packageField = ui.field(packageBox, "Package name of the separate app",
            prefs.getString(PatchChoiceKeys.SEPARATE_PACKAGE, PatchChoices.DEFAULT_SEPARATE_PACKAGE),
            PatchChoices.DEFAULT_SEPARATE_PACKAGE,
            "Keep ${PatchChoices.DEFAULT_SEPARATE_PACKAGE} unless you know why: the manager can only see the separate app under that name.",
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS)
        savedInstanceState?.getString(KEY_PACKAGE)?.let { packageField.edit.setText(it) }
        // Not saved yet: on recreation (rotation) the screen shows what the user had changed, not the saved choices.
        val restored = savedInstanceState?.takeIf { it.containsKey(KEY_SIG) }

        // -------- app
        ui.section(column, "On your home screen")
        val nameCard = ui.card(column)
        appName = ui.field(nameCard, "App name", prefs.getString(PatchChoiceKeys.APP_NAME, null), "Discord",
            "Leave empty to keep Discord's own name. Up to ${PatchChoices.MAX_APP_NAME} characters.",
            InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_WORDS)
        appName.edit.filters = arrayOf(InputFilter.LengthFilter(PatchChoices.MAX_APP_NAME))
        restored?.getString(KEY_APP_NAME)?.let { appName.edit.setText(it) }

        // -------- patching
        ui.section(column, "Patching")
        val patchCard = ui.card(column, paddingDp = Space.XS)
        sig = ui.switchRow(patchCard, Icon.SHIELD, "Signature spoofing (recommended)",
            "Discord sees its original signature, which keeps sign-in and Google services working.",
            restored?.getBoolean(KEY_SIG) ?: prefs.getBoolean(PatchChoiceKeys.SIG_BYPASS, true)) { _, _ -> }

        ui.section(column, "Plugins and files")
        val filesCard = ui.card(column, paddingDp = Space.XS)
        files = ui.switchRow(filesCard, Icon.FOLDER, "Show Discord's files in the Files app",
            "Lets the Plugins screen add plugins without root. Anyone who can unlock this phone can then read Discord's files.",
            restored?.getBoolean(KEY_FILES) ?: prefs.getBoolean(PatchChoiceKeys.FILES_ACCESS, false)) { box, on -> if (on) filesAccessWarning(box) }

        ui.section(column, "After installing")
        val keepCard = ui.card(column, paddingDp = Space.XS)
        keep = ui.switchRow(keepCard, Icon.DOWNLOAD, "Keep patched APKs",
            "Keeps the patched APK files after installing, to export them from Settings.",
            restored?.getBoolean(KEY_KEEP) ?: prefs.getBoolean(PatchChoiceKeys.KEEP_PATCHED_APKS, false)) { _, _ -> }

        ui.body(column, "Client mods break Discord's Terms of Service; accounts can be banned.", secondary = true,
            type = Type.CAPTION, top = Space.L).setPadding(dp(Space.XS), 0, dp(Space.XS), 0)
        setBeside(beside, announce = false)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(KEY_BESIDE, beside)
        outState.putString(KEY_PACKAGE, packageField.value)
        outState.putString(KEY_APP_NAME, appName.value)
        outState.putBoolean(KEY_SIG, sig.isChecked)
        // Unconfirmed (the warning was still open) counts as off.
        outState.putBoolean(KEY_FILES, files.isChecked && !filesWarningOpen)
        outState.putBoolean(KEY_KEEP, keep.isChecked)
    }

    /** A selectable card with a title, a chip and pros (✓) and cons (!) lines. */
    private fun choiceCard(parent: LinearLayout, icon: Icon, title: String, chip: String, points: List<Pair<Boolean, String>>,
        onPick: () -> Unit): LinearLayout {
        val card = ui.card(parent, CardTone.OUTLINED)
        val head = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        head.addView(ui.icon(icon, ui.c.primary, 24), LinearLayout.LayoutParams(dp(24), dp(24)).apply { marginEnd = dp(Space.M) })
        head.addView(ui.text(title, Type.TITLE_SMALL, ui.c.onSurface), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        head.addView(ui.chip(chip, if (chip == "Experimental") Tone.WARNING else Tone.SUCCESS))
        card.addView(head)
        for ((good, text) in points) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(0, dp(Space.S), 0, 0)
            }
            row.addView(ui.icon(if (good) Icon.CHECK else Icon.WARNING, if (good) ui.c.success else ui.c.warning, 18),
                LinearLayout.LayoutParams(dp(18), dp(18)).apply { marginEnd = dp(Space.S); topMargin = dp(1) })
            row.addView(ui.text(text, Type.BODY, ui.c.onSurfaceVariant), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            card.addView(row)
        }
        ui.clickable(card, Radius.LARGE, onPick)
        card.contentDescription = "$title, $chip. " + points.joinToString(". ") { it.second }
        return card
    }

    private fun setBeside(on: Boolean, announce: Boolean = true) {
        beside = on
        for ((card, selected) in listOf(replaceCard to !on, besideCard to on)) {
            card.background = if (selected) ui.shape(ui.c.secondaryContainer, Radius.LARGE, ui.c.primary, 2)
            else ui.shape(ui.c.background, Radius.LARGE, ui.c.outlineVariant, 1)
            card.isSelected = selected
            card.stateDescriptionCompat(if (selected) "selected" else "not selected")
        }
        packageBox.visibility = if (on) View.VISIBLE else View.GONE
        if (announce) packageBox.announceForAccessibility(if (on) "Beside the official Discord selected" else "Replace the official Discord selected")
    }

    private fun View.stateDescriptionCompat(text: String) {
        if (android.os.Build.VERSION.SDK_INT >= 30) stateDescription = text
    }

    private fun filesAccessWarning(box: Switch) {
        dialog().icon(Icon.WARNING, CardTone.WARNING).title("Files access")
            .message("The patched Discord will show its private folder (including your login data) in the " +
                "system Files app. The folder becomes readable AND writable by anyone who can unlock this phone " +
                "and by any app you grant it to. Anything written to files/fushicho/plugins runs inside Discord " +
                "with full access to your account. Only turn this on if you need to add plugins or edit config.json.")
            .button("Cancel") { box.isChecked = false }
            .button("Turn on", ButtonStyle.PRIMARY)
            .onCancel { box.isChecked = false }
            .onDismiss { filesWarningOpen = false }
            .show()
        filesWarningOpen = true
    }

    private fun save() {
        val pkg = packageField.value.trim()
        val problem = PatchChoices.packageProblem(pkg)
        if (beside && problem != null) {
            packageField.error(problem)
            packageField.edit.requestFocus()
            (packageBox.parent?.parent?.parent as? ScrollView)?.smoothScrollTo(0, packageBox.top)
            return
        }
        packageField.error(null)
        val name = PatchChoices.cleanAppName(appName.value)
        val edit = prefs.edit()
        if (name == null) edit.remove(PatchChoiceKeys.APP_NAME) else edit.putString(PatchChoiceKeys.APP_NAME, name)
        if (problem == null) edit.putString(PatchChoiceKeys.SEPARATE_PACKAGE, pkg)
        edit.putBoolean(PatchChoiceKeys.BESIDE_OFFICIAL, beside)
            .putBoolean(PatchChoiceKeys.SIG_BYPASS, sig.isChecked)
            .putBoolean(PatchChoiceKeys.FILES_ACCESS, files.isChecked)
            .putBoolean(PatchChoiceKeys.KEEP_PATCHED_APKS, keep.isChecked)
            .apply()
        setResult(RESULT_OK)
        finish()
    }

    companion object {
        /** Boolean: preset "install beside the official Discord". Without it, the saved choice is used. */
        const val EXTRA_BESIDE = "dev.fushicho.manager.BESIDE"

        /** Boolean: the run patches picked files (the button then says so). */
        const val EXTRA_FOR_FILES = "dev.fushicho.manager.FOR_FILES"

        private const val KEY_BESIDE = "beside"
        private const val KEY_PACKAGE = "package"
        private const val KEY_APP_NAME = "appName"
        private const val KEY_SIG = "sigBypass"
        private const val KEY_FILES = "filesAccess"
        private const val KEY_KEEP = "keepApks"
    }
}
