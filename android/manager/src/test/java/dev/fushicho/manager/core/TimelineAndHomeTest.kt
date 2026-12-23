// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Locale
import java.util.TimeZone

class TimelineAndHomeTest {
    @Test
    fun groupStateFollowsItsSteps() {
        val p = StepState.PENDING
        val r = StepState.RUNNING
        val s = StepState.SUCCESS
        val e = StepState.ERROR
        val k = StepState.SKIPPED
        assertEquals(p, Timeline.groupState(listOf(p, p)))
        assertEquals(r, Timeline.groupState(listOf(s, r, p)))
        assertEquals(r, Timeline.groupState(listOf(s, p)))
        assertEquals(e, Timeline.groupState(listOf(s, e, k)))
        assertEquals(s, Timeline.groupState(listOf(s, k)))
        assertEquals(k, Timeline.groupState(listOf(k, k)))
        assertEquals(p, Timeline.groupState(emptyList()))
    }

    @Test
    fun groupsKeepOrderAndAddUpTime() {
        var now = 0L
        val steps = RunSteps(RunPlans.fromInstalled) { now }
        steps.start(StepId.CHECK_DISCORD)
        now = 400
        steps.succeed(StepId.CHECK_DISCORD)
        steps.start(StepId.COLLECT_FILES)
        now = 2_400
        steps.succeed(StepId.COLLECT_FILES)
        steps.skip(StepId.RECOVER_ORIGINALS, "Not patched")
        steps.start(StepId.CHECK_SPACE)
        now = 2_500
        val groups = Timeline.groups(steps.rows())
        assertEquals(listOf(StepGroup.PREPARE, StepGroup.PATCH, StepGroup.INSTALL), groups.map { it.group })
        val prepare = groups[0]
        assertEquals(StepState.RUNNING, prepare.state)
        assertEquals("2 of 4 done", prepare.summary)
        assertEquals("2.5 s", prepare.time)
        assertEquals(StepState.PENDING, groups[1].state)
        assertEquals("Waiting", groups[1].summary)
        assertNull(groups[1].time)
        assertEquals("Prepare: 2 of 4 done, 2.5 s", Timeline.spoken(prepare))
    }

    @Test
    fun spokenStepIncludesStateTimeAndNote() {
        val row = StepRow(StepId.PATCH_APKS, "Patch 4 APK files", StepState.ERROR, "12 s", "Out of space\n", 12_000)
        assertEquals("Patch 4 APK files, failed, 12 s. Out of space", Timeline.spoken(row))
        val pending = StepRow(StepId.INSTALL, "Install patched Discord", StepState.PENDING, null, null)
        assertEquals("Install patched Discord, waiting", Timeline.spoken(pending))
        assertTrue(Timeline.showsPercent(row.copy(state = StepState.RUNNING)))
        assertFalse(Timeline.showsPercent(row))
        assertFalse(Timeline.showsPercent(pending.copy(state = StepState.RUNNING)))
    }

    private fun discord(pkg: String = "com.discord", loader: String? = null, patched: Boolean = loader != null) =
        InstalledDiscord(pkg, "250.1", 250001, patched, loader, setOf("ab"))

    private fun hero(
        busy: Boolean = false,
        pending: String? = null,
        official: InstalledDiscord? = discord(),
        target: InstalledDiscord? = official,
        state: DiscordState = DiscordState.OFFICIAL,
        beside: Boolean = false,
        bundled: String? = "1.2.0",
        bundledId: String? = null,
    ) = HomeHero.decide(busy, pending, official, target, state, beside, "dev.fushicho.discord", bundled?.let { LoaderBuild(it, bundledId) })

    @Test
    fun heroPicksTheNextStep() {
        assertEquals(HeroKind.WORKING, hero(busy = true, pending = "com.discord").kind)
        assertNull(hero(busy = true).action)
        assertEquals(HeroKind.INSTALL_READY, hero(pending = "com.discord").kind)
        assertEquals(HeroKind.GET_DISCORD, hero(official = null, target = null, state = DiscordState.NOT_INSTALLED).kind)
        val install = hero()
        assertEquals(HeroKind.INSTALL, install.kind)
        assertEquals("Install Fushicho", install.action)
        assertTrue(install.line.contains("250.1"))
        val ours = discord(loader = "1.1.0")
        assertEquals(HeroKind.UPDATE_LOADER, hero(official = ours, state = DiscordState.FUSHICHO_OURS).kind)
        assertEquals("Update loader", hero(official = ours, state = DiscordState.FUSHICHO_OURS).action)
        val current = discord(loader = "1.2.0")
        assertEquals(HeroKind.UP_TO_DATE, hero(official = current, state = DiscordState.FUSHICHO_OURS).kind)
        // The same version, but another build of it: offered too.
        val rebuilt = hero(official = current.copy(embeddedLoaderId = "a"), state = DiscordState.FUSHICHO_OURS, bundledId = "b")
        assertEquals(HeroKind.UPDATE_LOADER, rebuilt.kind)
        assertEquals("Puts this manager's build of loader 1.2.0 into Discord, in place. You stay logged in.", rebuilt.line)
        assertEquals(HeroKind.UP_TO_DATE, hero(official = current.copy(embeddedLoaderId = "a"), state = DiscordState.FUSHICHO_OURS, bundledId = "a").kind)
        assertEquals(HeroKind.REINSTALL, hero(official = ours, state = DiscordState.FUSHICHO_OTHER_KEY).kind)
    }

    @Test
    fun heroBesideTheOfficialApp() {
        // No separate copy yet: offer to make it, never to replace the official app.
        val first = hero(beside = true, target = null, state = DiscordState.NOT_INSTALLED)
        assertEquals(HeroKind.INSTALL_SEPARATE, first.kind)
        assertTrue(first.line.contains("dev.fushicho.discord"))
        val copy = discord("dev.fushicho.discord", loader = "1.1.0")
        assertEquals(HeroKind.UPDATE_LOADER, hero(beside = true, target = copy, state = DiscordState.FUSHICHO_OURS).kind)
        // A separate copy alone (official Discord uninstalled) still counts as something to patch.
        assertEquals(HeroKind.UPDATE_LOADER, hero(beside = true, official = null, target = copy, state = DiscordState.FUSHICHO_OURS).kind)
    }

    @Test
    fun logListFormatsDurationsAndBadges() {
        assertEquals("1 min 05 s", LogList.duration(1_000, 66_000))
        assertNull(LogList.duration(10_000, 5_000))
        assertNull(LogList.duration(0, 2L * 24 * 60 * 60 * 1000))
        assertEquals(Tone.SUCCESS, LogList.tone(RunOutcome.INSTALLED))
        assertEquals(Tone.ERROR, LogList.tone(RunOutcome.FAILED))
        assertEquals(Tone.NEUTRAL, LogList.tone(null))
        assertEquals("Interrupted", LogList.badge(RunOutcome.RUNNING))
        assertEquals("Installed · 12 s", LogList.subtitle(RunOutcome.INSTALLED, "12 s"))
        assertEquals("Unknown", LogList.subtitle(null, null))
        val title = LogList.title(0L, Locale.UK, TimeZone.getTimeZone("UTC"))
        assertTrue(title, title.contains("1970") && title.contains("00:00"))
    }
}
