// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RunStepsTest {
    private var now = 1_000L
    private fun steps(order: List<StepId> = RunPlans.fromInstalled) = RunSteps(order) { now }

    @Test fun startsAllPending() {
        val s = steps()
        assertTrue(s.rows().all { it.state == StepState.PENDING && it.time == null })
        assertFalse(s.isRunning())
    }

    @Test fun runningShowsElapsedAndFinishedShowsDuration() {
        val s = steps()
        s.start(StepId.CHECK_DISCORD)
        now += 400
        assertEquals("0.4 s", s.rows().first().time)
        assertTrue(s.isRunning())
        now += 1_100
        s.succeed(StepId.CHECK_DISCORD)
        now += 50_000
        val row = s.rows().first()
        assertEquals(StepState.SUCCESS, row.state)
        assertEquals("1.5 s", row.time)
    }

    @Test fun failureKeepsReasonAndLateReportsAreIgnored() {
        val s = steps()
        s.start(StepId.CHECK_SPACE)
        now += 20
        assertEquals(StepId.CHECK_SPACE, s.failRunning("Not enough free storage"))
        s.succeed(StepId.CHECK_SPACE) // too late: stays failed
        s.start(StepId.CHECK_SPACE)
        val row = s.rows().first { it.id == StepId.CHECK_SPACE }
        assertEquals(StepState.ERROR, row.state)
        assertEquals("Not enough free storage", row.note)
        assertTrue(s.hasError())
        assertNull(s.failRunning("nothing running"))
    }

    @Test fun skippedStepsHaveNoTime() {
        val s = steps()
        s.skip(StepId.RECOVER_ORIGINALS, "Discord isn't patched")
        val row = s.rows().first { it.id == StepId.RECOVER_ORIGINALS }
        assertEquals(StepState.SKIPPED, row.state)
        assertNull(row.time)
        s.skipRest(StepGroup.INSTALL, "cancelled")
        assertEquals(StepState.SKIPPED, s.state(StepId.INSTALL))
        assertEquals(StepState.PENDING, s.state(StepId.ADD_LOADER))
    }

    @Test fun succeedWithoutStartTakesNoTime() {
        val s = steps()
        s.succeed(StepId.ADD_LOADER, "0.3.0")
        assertEquals("0.0 s", s.rows().first { it.id == StepId.ADD_LOADER }.time)
    }

    @Test fun notesOnlyForRunningStepsAndRename() {
        val s = steps()
        s.note(StepId.PATCH_APKS, "ignored")
        assertNull(s.rows().first { it.id == StepId.PATCH_APKS }.note)
        s.rename(StepId.PATCH_APKS, "Patch 4 APK files")
        s.start(StepId.PATCH_APKS)
        s.note(StepId.PATCH_APKS, "APK 2 of 4")
        val row = s.rows().first { it.id == StepId.PATCH_APKS }
        assertEquals("Patch 4 APK files", row.label)
        assertEquals("APK 2 of 4", row.note)
    }

    @Test fun unknownStepsAreIgnored() {
        val s = steps(RunPlans.installOnly)
        s.start(StepId.CHECK_DISCORD)
        assertFalse(s.has(StepId.CHECK_DISCORD))
        assertNull(s.state(StepId.CHECK_DISCORD))
    }

    @Test(expected = IllegalArgumentException::class) fun duplicatesRejected() {
        RunSteps(listOf(StepId.INSTALL, StepId.INSTALL))
    }

    @Test fun plansHaveEveryGroupInOrder() {
        for (plan in listOf(RunPlans.fromInstalled, RunPlans.fromFiles)) {
            assertEquals(StepGroup.entries.toList(), plan.map { it.group }.distinct())
            assertEquals(plan.map { it.group }.sortedBy { it.ordinal }, plan.map { it.group })
        }
    }

    @Test fun rendersGroupsWithSymbols() {
        val s = steps(RunPlans.installOnly)
        s.skip(StepId.UNINSTALL_OLD)
        s.start(StepId.INSTALL)
        now += 2_000
        s.fail(StepId.INSTALL, "Cancelled.\nTry again")
        assertEquals(
            "Install\n  – Uninstall the old Discord  skipped\n  ✗ Install patched Discord  (2.0 s)\n      Cancelled.\n      Try again",
            s.render(),
        )
    }

    @Test fun durations() {
        assertEquals("0.0 s", Durations.format(-5))
        assertEquals("9.9 s", Durations.format(9_949))
        assertEquals("42 s", Durations.format(42_900))
        assertEquals("2 min 05 s", Durations.format(125_000))
    }
}
