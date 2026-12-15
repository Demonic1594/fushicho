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
