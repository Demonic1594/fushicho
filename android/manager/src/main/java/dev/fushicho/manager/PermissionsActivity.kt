// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.view.Gravity
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.TextView
import dev.fushicho.manager.core.InstallerChoice
import dev.fushicho.manager.core.ManagerKeys
import dev.fushicho.manager.core.PermissionAction
import dev.fushicho.manager.core.PermissionChecklist
import dev.fushicho.manager.core.PermissionFacts
import dev.fushicho.manager.core.PermissionId
import dev.fushicho.manager.core.PermissionNeed
import dev.fushicho.manager.core.PermissionRow
import dev.fushicho.manager.core.PermissionState
import dev.fushicho.manager.core.Tone
import dev.fushicho.manager.ui.ButtonStyle
import dev.fushicho.manager.ui.CardTone
import dev.fushicho.manager.ui.Icon
import dev.fushicho.manager.ui.ScreenActivity
import dev.fushicho.manager.ui.Space
import dev.fushicho.manager.ui.Type

/**
 * The permission checklist: each permission the manager uses, whether it is granted, and a
 * button that asks for it or opens the right system screen. Opens by itself at the first start
 * and from Settings. The battery entry opens the system's battery optimisation list
 * (ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS) rather than asking directly: a direct request needs
 * an extra permission that Google Play only allows for a few kinds of apps, and the manager's work
 * already runs in a foreground service.
 */
class PermissionsActivity : ScreenActivity() {
    private lateinit var list: LinearLayout
    private lateinit var summary: TextView
    private var firstStart = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        firstStart = intent.getBooleanExtra(EXTRA_FIRST_START, false)
        val footer = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(ui.c.surface)
            setPadding(dp(Space.L), dp(Space.M), dp(Space.L), dp(Space.M))
        }
        ui.buttons(footer, ui.button(if (firstStart) "Done" else "Close", ButtonStyle.PRIMARY) { finish() }, top = 0, alignEnd = true)
        val column = setScreen("Permissions", back = true, footer = footer)
        ui.body(column, if (firstStart) {
            "Before the first install, check what the manager may do. Only installing apps is required; " +
                "you can change all of this later in Settings › Permissions."
        } else {
            "What the manager may do on this phone. Only installing apps is required."
        }, secondary = true, top = 0)
        summary = ui.body(column, "", type = Type.LABEL, top = Space.M)
        list = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(Space.M), 0, 0)
        }
        column.addView(list)
        settings.edit().putBoolean(ManagerKeys.CHECKLIST_SEEN, true).apply()
    }

    override fun onResume() {
        super.onResume()
        render()
    }

    private fun facts() = PermissionFacts(
        sdk = Build.VERSION.SDK_INT,
        canInstallApps = packageManager.canRequestPackageInstalls(),
        notificationsGranted = Build.VERSION.SDK_INT < PermissionChecklist.NOTIFICATIONS_SDK ||
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED,
        notificationAsks = settings.getInt(ManagerKeys.NOTIFICATION_ASKS, 0),
        notificationRationale = Build.VERSION.SDK_INT >= PermissionChecklist.NOTIFICATIONS_SDK &&
            shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS),
        ignoringBatteryOptimizations = getSystemService(PowerManager::class.java)?.isIgnoringBatteryOptimizations(packageName) == true,
        installer = InstallerChoice.effective(
            InstallerChoice.fromKey(settings.getString(ManagerKeys.INSTALLER, null)), RootInstall.available()),
    )

    private fun render() {
        list.removeAllViews()
        val rows = PermissionChecklist.rows(facts()).filter { it.state != PermissionState.NOT_NEEDED }
        val granted = rows.count { it.state == PermissionState.GRANTED }
        val requiredMissing = rows.any { it.state == PermissionState.MISSING && it.need == PermissionNeed.REQUIRED }
        summary.text = "$granted of ${rows.size} allowed" + if (requiredMissing) " · installing apps is still needed" else ""
        summary.setTextColor(if (requiredMissing) ui.c.error else ui.c.onSurfaceVariant)
        for (row in rows) {
            val ok = row.state == PermissionState.GRANTED
            val required = row.need == PermissionNeed.REQUIRED
            val c = ui.card(list, if (!ok && required) CardTone.OUTLINED else CardTone.SURFACE)
            val head = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            val badge = when {
                ok -> ui.iconBadge(Icon.CHECK, ui.c.successContainer, ui.c.onSuccessContainer)
                required -> ui.iconBadge(Icon.WARNING, ui.c.errorContainer, ui.c.onErrorContainer)
                else -> ui.iconBadge(iconOf(row.id), ui.c.secondaryContainer, ui.c.onSecondaryContainer)
            }
            badge.contentDescription = null
            head.addView(badge, LinearLayout.LayoutParams(dp(40), dp(40)).apply { marginEnd = dp(Space.M) })
            val texts = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            ui.title(texts, titleOf(row.id)).isAccessibilityHeading = true
            head.addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            head.addView(ui.chip(stateLabel(row), when {
                ok -> Tone.SUCCESS
                required -> Tone.ERROR
                row.need == PermissionNeed.RECOMMENDED -> Tone.WARNING
                else -> Tone.NEUTRAL
            }))
            head.contentDescription = "${titleOf(row.id)}: ${stateLabel(row)}"
            c.addView(head)
            ui.body(c, explain(row), secondary = true, top = Space.S)
            if (row.action != PermissionAction.NONE) {
                val label = if (row.action == PermissionAction.ASK) "Allow" else "Open settings"
                ui.buttons(c, ui.button(label, if (required && !ok) ButtonStyle.PRIMARY else ButtonStyle.TONAL,
                    if (row.action == PermissionAction.ASK) null else Icon.OPEN) { act(row) }.apply {
                    contentDescription = "$label: ${titleOf(row.id)}"
                })
            }
        }
    }

    private fun iconOf(id: PermissionId) = when (id) {
        PermissionId.INSTALL_APPS -> Icon.DOWNLOAD
        PermissionId.NOTIFICATIONS -> Icon.BELL
        PermissionId.BATTERY -> Icon.BATTERY
    }

    private fun titleOf(id: PermissionId) = when (id) {
        PermissionId.INSTALL_APPS -> "Install apps"
        PermissionId.NOTIFICATIONS -> "Notifications"
        PermissionId.BATTERY -> "Battery optimisation"
    }

    private fun stateLabel(row: PermissionRow): String = when {
        row.state == PermissionState.GRANTED -> "Allowed"
        row.need == PermissionNeed.REQUIRED -> "Required"
        row.need == PermissionNeed.RECOMMENDED -> "Recommended"
        else -> "Optional"
    }

    private fun explain(row: PermissionRow): String = when (row.id) {
        PermissionId.INSTALL_APPS -> if (row.need == PermissionNeed.REQUIRED) {
            "Lets the manager hand the patched Discord to Android's installer. You confirm every install."
        } else {
            "Not needed while the root installer is chosen in Settings."
        }
        PermissionId.NOTIFICATIONS ->
            "Shows the progress while you use other apps, and tells you when Discord is patched or installed."
        PermissionId.BATTERY ->
            "Some phones stop background work even with a progress notification. If patching stops when you switch " +
                "apps, find Fushicho Manager in this list and choose \"Don't optimise\" (or \"Unrestricted\")."
    }

    private fun act(row: PermissionRow) {
        when (row.id) {
            PermissionId.INSTALL_APPS -> open(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
            PermissionId.NOTIFICATIONS -> if (row.action == PermissionAction.ASK && Build.VERSION.SDK_INT >= PermissionChecklist.NOTIFICATIONS_SDK) {
                settings.edit().putBoolean(ManagerKeys.ASKED_NOTIFICATIONS, true)
                    .putInt(ManagerKeys.NOTIFICATION_ASKS, settings.getInt(ManagerKeys.NOTIFICATION_ASKS, 0) + 1).apply()
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQUEST_NOTIFICATIONS)
            } else {
                open(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
            }
            PermissionId.BATTERY -> open(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
    }

    /** Opens a system screen, falling back to the app's own settings page where a phone lacks it. */
    private fun open(intent: Intent) {
        try {
            startActivity(intent)
        } catch (e: ActivityNotFoundException) {
            try {
                startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName")))
            } catch (e2: ActivityNotFoundException) {
                toast("This phone has no settings screen for that.")
            }
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQUEST_NOTIFICATIONS) render()
    }

    companion object {
        const val EXTRA_FIRST_START = "dev.fushicho.manager.FIRST_START"
        private const val REQUEST_NOTIFICATIONS = 1
    }
}
