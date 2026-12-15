// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

/** The permissions on the checklist screen. */
enum class PermissionId { INSTALL_APPS, NOTIFICATIONS, BATTERY }

enum class PermissionNeed {
    /** Installing can't work without it. */
    REQUIRED,

    /** Helps, but the manager works without it. */
    RECOMMENDED,

    /** Only for phones that stop background work aggressively. */
    OPTIONAL,
}

enum class PermissionState { GRANTED, MISSING, NOT_NEEDED }

/** What a tap on a permission's button does. */
enum class PermissionAction {
    /** Android's runtime permission dialog. */
    ASK,

    /** A system settings screen where the user turns it on. */
    OPEN_SETTINGS,

    /** Nothing to do. */
    NONE,
}

data class PermissionRow(val id: PermissionId, val need: PermissionNeed, val state: PermissionState, val action: PermissionAction)

/** What the phone reports, read by the screen. */
data class PermissionFacts(
    val sdk: Int,
    val canInstallApps: Boolean,
    val notificationsGranted: Boolean,
    /** How many times the manager showed the notification dialog (it stops showing after two "Don't allow"). */
    val notificationAsks: Int,
    /** Activity.shouldShowRequestPermissionRationale for notifications. */
    val notificationRationale: Boolean,
    val ignoringBatteryOptimizations: Boolean,
    val installer: InstallerChoice,
)

/** Decisions for the permission checklist. Pure, unit-tested. */
object PermissionChecklist {
    const val NOTIFICATIONS_SDK = 33

    fun rows(f: PermissionFacts): List<PermissionRow> = listOf(installApps(f), notifications(f), battery(f))

    private fun installApps(f: PermissionFacts): PermissionRow {
        // Root installs go through `pm` and don't need "install unknown apps".
        val need = if (f.installer == InstallerChoice.ROOT) PermissionNeed.OPTIONAL else PermissionNeed.REQUIRED
        val state = if (f.canInstallApps) PermissionState.GRANTED else PermissionState.MISSING
        return PermissionRow(PermissionId.INSTALL_APPS, need, state,
            if (state == PermissionState.MISSING) PermissionAction.OPEN_SETTINGS else PermissionAction.NONE)
    }

    private fun notifications(f: PermissionFacts): PermissionRow {
        if (f.sdk < NOTIFICATIONS_SDK) {
            return PermissionRow(PermissionId.NOTIFICATIONS, PermissionNeed.RECOMMENDED, PermissionState.NOT_NEEDED, PermissionAction.NONE)
        }
        if (f.notificationsGranted) {
            return PermissionRow(PermissionId.NOTIFICATIONS, PermissionNeed.RECOMMENDED, PermissionState.GRANTED, PermissionAction.NONE)
        }
        return PermissionRow(PermissionId.NOTIFICATIONS, PermissionNeed.RECOMMENDED, PermissionState.MISSING,
            notificationAction(f.notificationAsks, f.notificationRationale))
    }

    /**
     * Android shows the notification dialog until the user taps "Don't allow" twice; after that a
     * request returns at once without a dialog. Before the first request the rationale flag is false
     * too, so the number of requests made tells the cases apart: ask while fewer than two were made,
     * or while Android says a rationale should be shown (one "Don't allow" so far); otherwise open
     * the app's notification settings.
     */
    fun notificationAction(asks: Int, rationale: Boolean): PermissionAction =
        if (asks < 2 || rationale) PermissionAction.ASK else PermissionAction.OPEN_SETTINGS

    private fun battery(f: PermissionFacts): PermissionRow {
        val state = if (f.ignoringBatteryOptimizations) PermissionState.GRANTED else PermissionState.MISSING
        return PermissionRow(PermissionId.BATTERY, PermissionNeed.OPTIONAL, state,
            if (state == PermissionState.MISSING) PermissionAction.OPEN_SETTINGS else PermissionAction.NONE)
    }

    /** True when something the manager can't install without is missing. */
    fun requiredMissing(rows: List<PermissionRow>): Boolean =
        rows.any { it.need == PermissionNeed.REQUIRED && it.state == PermissionState.MISSING }

    /** The checklist opens by itself once, at the first start. Later it is reached from Settings or the home banner. */
    fun showAtStart(seen: Boolean): Boolean = !seen
}
