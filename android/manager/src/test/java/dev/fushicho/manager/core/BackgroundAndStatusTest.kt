// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class BackgroundAndStatusTest {
    @get:Rule val tmp = TemporaryFolder()

    @Test fun notificationPermissionAskedOnceOnAndroid13Plus() {
        assertFalse(BackgroundRules.shouldAskForNotifications(32, granted = false, askedBefore = false))
        assertTrue(BackgroundRules.shouldAskForNotifications(33, granted = false, askedBefore = false))
        assertFalse(BackgroundRules.shouldAskForNotifications(34, granted = false, askedBefore = true))
        assertFalse(BackgroundRules.shouldAskForNotifications(35, granted = true, askedBefore = false))
    }

    @Test fun resultNotificationOnlyWhenHidden() {
        assertTrue(BackgroundRules.shouldPostResult(appVisible = false, notificationsAllowed = true))
        assertFalse(BackgroundRules.shouldPostResult(appVisible = true, notificationsAllowed = true))
        assertFalse(BackgroundRules.shouldPostResult(appVisible = false, notificationsAllowed = false))
        assertTrue(BackgroundRules.backMovesToBackground(true))
        assertFalse(BackgroundRules.backMovesToBackground(false))
        assertTrue(BackgroundRules.shouldShowPlayProtectNote(dismissed = false, shownThisProcess = false))
        assertFalse(BackgroundRules.shouldShowPlayProtectNote(dismissed = true, shownThisProcess = false))
        assertFalse(BackgroundRules.shouldShowPlayProtectNote(dismissed = false, shownThisProcess = true))
    }

    @Test fun afterPatchInstallsOnlyWhereHomeCanBeSeen() {
        assertEquals(BackgroundRules.AfterPatch.INSTALL_NOW, BackgroundRules.afterPatch(homeInFront = true, appVisible = true))
        assertEquals(BackgroundRules.AfterPatch.INSTALL_ON_RETURN, BackgroundRules.afterPatch(homeInFront = false, appVisible = true))
        assertEquals(BackgroundRules.AfterPatch.NOTIFY, BackgroundRules.afterPatch(homeInFront = false, appVisible = false))
        // The notification is only posted when nothing of the manager is visible.
        assertFalse(BackgroundRules.shouldPostResult(appVisible = true, notificationsAllowed = true))
    }

    @Test fun swipingTheManagerAwayOnlyEndsAnInstallThatWaitsForTheUser() {
        assertTrue(BackgroundRules.swipingAwayEndsRun(busy = true, installDialogOpen = true))
        assertFalse(BackgroundRules.swipingAwayEndsRun(busy = true, installDialogOpen = false))
        assertFalse(BackgroundRules.swipingAwayEndsRun(busy = false, installDialogOpen = true))
    }

    @Test fun throttle() {
        var now = 0L
        val t = ProgressThrottle(1000) { now }
        assertTrue(t.shouldUpdate("a", 1))
        assertFalse(t.shouldUpdate("a", 1)) // unchanged
        now = 10
        assertFalse(t.shouldUpdate("b", 2)) // too soon
        assertTrue(t.shouldUpdate("b", 2, force = true))
        now = 2000
        assertTrue(t.shouldUpdate("c", 3))
    }

    @Test fun resultNotices() {
        assertTrue(ResultNotice.forOutcome(RunOutcome.PATCHED, "").opensInstall)
        assertFalse(ResultNotice.forOutcome(RunOutcome.INSTALLED, "").opensInstall)
        assertEquals("No space", ResultNotice.forOutcome(RunOutcome.FAILED, "No space").text)
    }

    @Test fun workFileSizes() {
        val a = File(tmp.root, "a").apply { mkdirs() }
        File(a, "x").writeBytes(ByteArray(1000))
        File(a, "sub").mkdirs()
        File(a, "sub/y").writeBytes(ByteArray(24))
        assertEquals(1024L, WorkFiles.size(listOf(a, File(tmp.root, "missing"))))
        assertEquals("0 B", WorkFiles.human(-1))
        assertEquals("1 KB", WorkFiles.human(1024))
        assertEquals("1.5 MB", WorkFiles.human(1024L * 1536))
        assertEquals("2.00 GB", WorkFiles.human(2L * 1024 * 1024 * 1024))
    }

    @Test fun statusLines() {
        val d = InstalledDiscord("com.discord", "270.15", 270015, true, "0.3.0", emptySet())
        assertEquals("Discord 270.15 (270015) · com.discord", StatusText.discordLine(d))
        assertEquals("Discord: not installed", StatusText.discordLine(null))
        assertTrue("0.3.0" in StatusText.stateLine(DiscordState.FUSHICHO_OURS, "0.3.0"))
        for (s in DiscordState.entries) assertTrue(StatusText.stateLine(s, null).isNotBlank())
        assertEquals("com.discord 270.15 (270015), state FUSHICHO_OURS, loader 0.3.0", StatusText.forLog(d, DiscordState.FUSHICHO_OURS))
        assertEquals("not installed", StatusText.forLog(null, DiscordState.NOT_INSTALLED))
    }

    @Test fun aFullPhoneIsRecognisedInsideOtherErrors() {
        val full = java.io.IOException("write failed: ENOSPC (No space left on device)")
        assertTrue("storage ran full" in RunFailure.message(RuntimeException("Error when writing", RuntimeException(full)))!!)
        assertTrue("memory" in RunFailure.message(RuntimeException(OutOfMemoryError()))!!)
        assertEquals(null, RunFailure.message(java.io.IOException("Broken zip")))
        assertEquals(null, RunFailure.message(null))
        val a = RuntimeException("a")
        val b = RuntimeException("b", a)
        a.initCause(b) // a loop must not hang the manager
        assertEquals(null, RunFailure.message(a))
    }

    @Test fun aRunThatWasCutOffIsReported() {
        val now = 1_800_000_000_000
        fun log(outcome: RunOutcome?, at: Long = now - 60_000) = LogEntry(at, File("x"), outcome, null)
        assertTrue(LogList.wasCutOff(log(RunOutcome.RUNNING), ranHere = false, hasPending = false, now = now))
        assertFalse("still running, or done and its log is being written", LogList.wasCutOff(log(RunOutcome.RUNNING), ranHere = true, hasPending = false, now = now))
        assertFalse("the card offers the install", LogList.wasCutOff(log(RunOutcome.RUNNING), ranHere = false, hasPending = true, now = now))
        for (o in RunOutcome.entries - RunOutcome.RUNNING) assertFalse(LogList.wasCutOff(log(o), false, false, now))
        assertFalse("old news", LogList.wasCutOff(log(RunOutcome.RUNNING, now - 3 * 24 * 60 * 60 * 1000L), false, false, now))
        assertFalse(LogList.wasCutOff(null, false, false, now))
    }
}
