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
import dev.fushicho.manager.core.InstallerChoice
import dev.fushicho.manager.core.ManagerKeys
import dev.fushicho.manager.core.PermissionAction
import dev.fushicho.manager.core.PermissionChecklist
import dev.fushicho.manager.core.PermissionFacts
import dev.fushicho.manager.core.PermissionId
import dev.fushicho.manager.core.PermissionNeed
import dev.fushicho.manager.core.PermissionRow
import dev.fushicho.manager.core.PermissionState
import dev.fushicho.manager.ui.ScreenActivity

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
    private var firstStart = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        firstStart = intent.getBooleanExtra(EXTRA_FIRST_START, false)
        val column = setScreen("Permissions", up = true)
        body(column, if (firstStart) {
            "Before the first install, check what the manager may do. Only installing apps is required; " +
                "you can change all of this later in Settings › Permissions."
        } else {
            "What the manager may do on this phone. Only installing apps is required."
        }, secondary = true)
        list = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(12), 0, 0)
        }
        column.addView(list)
        buttonRow(column, button(if (firstStart) "Done" else "Close", ButtonStyle.FILLED) { finish() })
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
        for (row in PermissionChecklist.rows(facts())) {
            if (row.state == PermissionState.NOT_NEEDED) continue
            val c = card(list)
            val head = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            title(head, titleOf(row.id), 16f).layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            head.addView(badge(stateLabel(row), warn = row.state == PermissionState.MISSING && row.need == PermissionNeed.REQUIRED))
            c.addView(head)
            body(c, explain(row), secondary = true)
            if (row.action != PermissionAction.NONE) {
                buttonRow(c, button(if (row.action == PermissionAction.ASK) "Allow" else "Open settings", ButtonStyle.TONAL) { act(row) })
            }
        }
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
