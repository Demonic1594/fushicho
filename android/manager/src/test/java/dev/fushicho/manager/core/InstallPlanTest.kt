// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class InstallPlanTest {
    private val ours = "aa".repeat(32)
    private val discordKey = "bb".repeat(32)

    private fun discord(patched: Boolean = false, loader: String? = null, signer: String = discordKey, code: Long = 100) =
        InstalledDiscord("com.discord", "270.15", code, patched, loader, setOf(signer))

    @Test fun states() {
        assertEquals(DiscordState.NOT_INSTALLED, InstallPlans.state(null, ours))
        assertEquals(DiscordState.OFFICIAL, InstallPlans.state(discord(), ours))
        assertEquals(DiscordState.OTHER_PATCH, InstallPlans.state(discord(patched = true), ours))
        assertEquals(DiscordState.FUSHICHO_OURS, InstallPlans.state(discord(true, "0.1.0", ours.uppercase()), ours))
        assertEquals(DiscordState.FUSHICHO_OTHER_KEY, InstallPlans.state(discord(true, "0.1.0", discordKey), ours))
        // No key yet (fresh manager install): a patched Discord can't be ours.
        assertEquals(DiscordState.FUSHICHO_OTHER_KEY, InstallPlans.state(discord(true, "0.1.0", ours), null))
    }

    @Test fun noDiscordInstalled() {
        val r = InstallPlans.forInstalledSource(null, ours)
        assertTrue((r as Planned.Error).message.contains("isn't installed"))
        assertFalse(InstallPlans.forFileSource(null, ours).needsUninstall)
    }

    @Test fun officialDiscordMustBeUninstalledFirst() {
        val p = (InstallPlans.forInstalledSource(discord(), ours) as Planned.Ok).value
        assertTrue(p.needsUninstall)
        assertFalse(p.repatchFromInstalled)
    }

    @Test fun alreadyPatchedByUsUpdatesInPlace() {
        val p = (InstallPlans.forInstalledSource(discord(true, "0.1.0", ours), ours) as Planned.Ok).value
        assertFalse(p.needsUninstall)
        assertTrue(p.repatchFromInstalled)
        assertFalse(InstallPlans.forFileSource(discord(true, "0.1.0", ours), ours).needsUninstall)
    }

    @Test fun patchedWithAnotherKeyOrModIsRepatchedAfterUninstall() {
        for (d in listOf(discord(true, "0.1.0"), discord(true, null))) {
            val p = (InstallPlans.forInstalledSource(d, ours) as Planned.Ok).value
            assertTrue(p.needsUninstall)
            assertTrue(p.repatchFromInstalled)
        }
    }

    @Test fun downgradeOnlyMattersWhenKeepingTheApp() {
        val installed = discord(true, "0.1.0", ours, code = 200)
        val keep = InstallPlans.forFileSource(installed, ours)
        assertNotNull(InstallPlans.downgradeProblem(installed, keep, 199))
        assertNull(InstallPlans.downgradeProblem(installed, keep, 200))
        val replace = InstallPlans.forFileSource(discord(code = 200), ours)
        assertNull(InstallPlans.downgradeProblem(discord(code = 200), replace, 1))
    }

    @Test fun failureMessages() {
        assertTrue(InstallStatus.describe(1, "INSTALL_FAILED_MISSING_SPLIT: Missing split for com.discord").contains("split APK is missing"))
        assertTrue(InstallStatus.describe(7, "INSTALL_FAILED_NO_MATCHING_ABIS").contains("processor"))
        assertTrue(InstallStatus.describe(5, "INSTALL_FAILED_UPDATE_INCOMPATIBLE: Package com.discord signatures do not match").contains("Uninstall it first"))
        assertEquals("Cancelled.", InstallStatus.describe(InstallStatus.FAILURE_ABORTED, null))
        assertTrue(InstallStatus.describe(InstallStatus.FAILURE_STORAGE, "").contains("storage"))
        assertEquals("Installation failed: boom", InstallStatus.describe(1, "boom"))
        assertEquals("Installation failed.", InstallStatus.describe(42, null))
    }

    /** Android reports an install that Play Protect blocked with the same status as one the user cancelled. */
    @Test fun aBlockedInstallIsNotCalledCancelled() {
        for (raw in listOf("INSTALL_FAILED_VERIFICATION_FAILURE: Install not allowed", "INSTALL_FAILED_VERIFICATION_TIMEOUT")) {
            val text = InstallStatus.describe(InstallStatus.FAILURE_ABORTED, raw)
            assertTrue(text, "Play Protect" in text && "Cancelled" !in text)
        }
        assertEquals("Cancelled.", InstallStatus.describe(InstallStatus.FAILURE_ABORTED, "INSTALL_FAILED_ABORTED: User rejected permissions"))
        // The log and the result card must not call it cancelled either.
        assertFalse(InstallStatus.cancelled(InstallStatus.FAILURE_ABORTED, "INSTALL_FAILED_VERIFICATION_FAILURE: x"))
        assertTrue(InstallStatus.cancelled(InstallStatus.FAILURE_ABORTED, "INSTALL_FAILED_ABORTED: User rejected permissions"))
        assertTrue(InstallStatus.cancelled(InstallStatus.FAILURE_ABORTED, null))
        assertFalse(InstallStatus.cancelled(InstallStatus.FAILURE, null))
        val restricted = InstallStatus.describe(InstallStatus.FAILURE_INCOMPATIBLE, "INSTALL_FAILED_USER_RESTRICTED: Install canceled by user")
        assertTrue(restricted, "doesn't allow" in restricted && "compatible" !in restricted)
    }

    /** Android 16 QPR2 and newer check who made an app; the reason comes in an extra of the result. */
    @Test fun theDeveloperCheckSaysWhatToDo() {
        fun text(check: Int) = InstallStatus.describe(InstallStatus.FAILURE_ABORTED, "INSTALL_FAILED_VERIFICATION_FAILURE: x", check)
        assertTrue(text(InstallStatus.DEVELOPER_CHECK_NO_NETWORK), "offline" in text(InstallStatus.DEVELOPER_CHECK_NO_NETWORK))
        for (check in listOf(0, InstallStatus.DEVELOPER_CHECK_BLOCKED)) {
            assertTrue(text(check), "can't confirm who made it" in text(check) && "Install anyway" !in text(check))
        }
    }

    /** Uninstalling it would delete its data and leave Discord's own app in place: the patched one could never go over it. */
    @Test fun aDiscordThatCameWithThePhoneIsNotUninstalled() {
        val d = InstalledDiscord("com.discord", "1", 100, false, null, setOf("bb".repeat(32)), partOfSystem = true)
        val plan = InstallPlans.forInstalledSource(d, null)
        assertTrue(plan is Planned.Error && "Beside the official Discord" in plan.message)
        assertTrue(InstallPlans.systemAppProblem(d, InstallPlans.forFileSource(d, null)) != null)
        assertEquals(null, InstallPlans.systemAppProblem(d.copy(partOfSystem = false), InstallPlans.forFileSource(d, null)))
        assertEquals(null, InstallPlans.systemAppProblem(null, InstallPlans.forFileSource(null, null)))
        // Beside it, the official app is only read.
        assertTrue(InstallPlans.forSeparateFromInstalled(d, null, null) is Planned.Ok)
    }

    @Test fun comingBackWithoutThePermissionIsNotSilent() {
        assertTrue(ResumeInstall.stillRefused(awaitingPermission = true, canInstall = false, hasPending = true, busy = false))
        assertFalse(ResumeInstall.stillRefused(true, true, true, false))
        assertFalse(ResumeInstall.stillRefused(false, false, true, false))
        assertFalse(ResumeInstall.stillRefused(true, false, false, false))
        assertFalse(ResumeInstall.stillRefused(true, false, true, true))
    }

    @Test fun aFailedUninstallIsNotCalledAnInstall() {
        for (raw in listOf("DELETE_FAILED_DEVICE_POLICY_MANAGER", "DELETE_FAILED_OWNER_BLOCKED", "DELETE_FAILED_USER_RESTRICTED")) {
            val text = InstallStatus.describe(InstallStatus.FAILURE_BLOCKED, raw)
            assertTrue(text, "uninstall" in text && "Installation" !in text)
        }
        val other = InstallStatus.describe(InstallStatus.FAILURE, "DELETE_FAILED_INTERNAL_ERROR")
        assertTrue(other, "uninstall" in other && "Installation" !in other && "DELETE_FAILED_INTERNAL_ERROR" in other)
        assertEquals("Cancelled.", InstallStatus.describe(InstallStatus.FAILURE_ABORTED, "DELETE_FAILED_ABORTED"))
    }

    @Test fun resumeInstallOnlyAfterThePermissionScreen() {
        assertTrue(ResumeInstall.shouldContinue(awaitingPermission = true, canInstall = true, hasPending = true, busy = false))
        // Not sent to the permission screen: an ordinary resume never starts an install.
        assertFalse(ResumeInstall.shouldContinue(false, true, true, false))
        // Permission still off, nothing patched, or a job already running: wait for a tap.
        assertFalse(ResumeInstall.shouldContinue(true, false, true, false))
        assertFalse(ResumeInstall.shouldContinue(true, true, false, false))
        assertFalse(ResumeInstall.shouldContinue(true, true, true, true))
    }

    @Test fun onlyUncommittedSessionsAreAbandoned() {
        assertTrue(InstallSessions.isStale(29, committed = false))
        // Committed: maybe the install the user is confirming right now.
        assertFalse(InstallSessions.isStale(35, committed = true))
        // Android 9 can't tell.
        assertFalse(InstallSessions.isStale(28, committed = false))
    }
}
