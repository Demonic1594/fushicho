// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

/** Decisions around working in the background (notifications, the back key). Pure, unit-tested. */
object BackgroundRules {
    /** Android 13 (API 33) added the runtime notification permission. Ask once, before the first run. */
    fun shouldAskForNotifications(sdk: Int, granted: Boolean, askedBefore: Boolean): Boolean =
        sdk >= 33 && !granted && !askedBefore

    /** A result notification is only useful when the user isn't looking at the manager. */
    fun shouldPostResult(appVisible: Boolean, notificationsAllowed: Boolean): Boolean =
        !appVisible && notificationsAllowed

    /** Back while a job runs moves the app to the background instead of closing it. */
    fun backMovesToBackground(busy: Boolean): Boolean = busy

    /**
     * The manager was swiped away from the recent apps. Android's install dialog is part of the
     * same task and goes with it, without a result: a run that waits for that dialog has to end
     * here, or the manager stays "working" for good. Patching goes on in the background.
     */
    fun swipingAwayEndsRun(busy: Boolean, installDialogOpen: Boolean): Boolean = busy && installDialogOpen

    fun shouldShowPlayProtectNote(dismissed: Boolean, shownThisProcess: Boolean): Boolean =
        !dismissed && !shownThisProcess

    /** What happens when patching ends successfully (see [afterPatch]). */
    enum class AfterPatch {
        /** Home is in front: go on with the install now. */
        INSTALL_NOW,
        /** Another manager screen covers Home: go on when Home is back in front. */
        INSTALL_ON_RETURN,
        /** The manager isn't visible: the result notification offers the install. */
        NOTIFY,
    }

    /**
     * [homeInFront]: Home is resumed. [appVisible]: any manager screen is visible. Home's dialogs
     * would not be seen under another manager screen, which also suppresses the notification.
     */
    fun afterPatch(homeInFront: Boolean, appVisible: Boolean): AfterPatch = when {
        homeInFront -> AfterPatch.INSTALL_NOW
        appVisible -> AfterPatch.INSTALL_ON_RETURN
        else -> AfterPatch.NOTIFY
    }
}

/**
 * Limits how often the progress notification is rebuilt: Android rate-limits notification
 * updates per app (updates beyond that are dropped), and every log line reports progress.
 */
class ProgressThrottle(private val minIntervalMillis: Long = 750, private val clock: () -> Long = System::currentTimeMillis) {
    private var lastAt = Long.MIN_VALUE
    private var lastPercent = Int.MIN_VALUE
    private var lastText: String? = null

    /** True if an update with these values should be shown now. */
    @Synchronized fun shouldUpdate(text: String, percent: Int, force: Boolean = false): Boolean {
        val now = clock()
        val changed = text != lastText || percent != lastPercent
        if (!changed && !force) return false
        if (!force && lastAt != Long.MIN_VALUE && now - lastAt < minIntervalMillis) return false
        lastAt = now
        lastPercent = percent
        lastText = text
        return true
    }
}

/** Texts of the notification posted when a run ends while the manager isn't visible. */
object ResultNotice {
    data class Notice(val title: String, val text: String, val opensInstall: Boolean)

    fun forOutcome(outcome: RunOutcome, message: String): Notice = when (outcome) {
        RunOutcome.PATCHED -> Notice("Discord is patched", "Tap to install it.", opensInstall = true)
        RunOutcome.INSTALLED -> Notice("Fushicho is installed", "Open Discord and log in.", opensInstall = false)
        RunOutcome.CANCELLED -> Notice("Install cancelled", message, opensInstall = false)
        RunOutcome.FAILED, RunOutcome.RUNNING -> Notice("Fushicho Manager: failed", message, opensInstall = false)
    }
}
