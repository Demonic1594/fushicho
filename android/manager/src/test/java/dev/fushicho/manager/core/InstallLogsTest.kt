// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.TimeZone

class InstallLogsTest {
    @get:Rule val tmp = TemporaryFolder()
    private val utc = TimeZone.getTimeZone("UTC")

    private val env = LogEnvironment(
        managerVersion = "0.1.0 (1)", loaderVersion = "0.3.0", discord = "com.discord 270.15 (270015), state OFFICIAL",
        device = "Google Pixel 8 (shiba)", android = "15 (API 35)", soc = null, abis = "arm64-v8a",
        freeStorage = "12.0 GB", options = "signature bypass 2, files access off", source = "installed Discord",
    )

    private fun patchLog(outcome: RunOutcome = RunOutcome.PATCHED, stack: String? = null) =
        InstallLogFormat.patchLog(0, outcome, env, "Prepare\n  ✓ Check", listOf("line 1", "line 2"), stack, utc)

    @Test fun patchLogLayout() {
        val text = patchLog(RunOutcome.FAILED, "java.io.IOException: boom\n\tat x")
        assertTrue(text.startsWith("Fushicho Manager install log\nStarted: 1970-01-01 00:00:00 +0000\nOutcome: Failed\n"))
        assertTrue("SoC: unavailable" in text)
        assertTrue("Manager: 0.1.0 (1)" in text && "Bundled loader: 0.3.0" in text && "Free storage: 12.0 GB" in text)
        assertTrue("== Error ==\njava.io.IOException: boom\n\tat x\n" in text)
        assertTrue(text.indexOf("== Steps ==") < text.indexOf("== Error ==") && text.indexOf("== Error ==") < text.indexOf("== Log =="))
        assertTrue(text.endsWith("== Log ==\nline 1\nline 2\n"))
        assertFalse("== Error ==" in patchLog())
    }

    @Test fun installSectionIsReplacedNotAppendedTwice() {
        val first = InstallLogFormat.withInstallSection(patchLog(), RunOutcome.RUNNING, "Uninstalling")
        val second = InstallLogFormat.withInstallSection(first, RunOutcome.INSTALLED, "Installed\nresult 0")
        assertEquals(1, Regex("== Install ==").findAll(second).count())
        assertTrue(second.endsWith("== Install ==\nInstalled\nresult 0\n"))
        assertEquals(RunOutcome.INSTALLED, InstallLogFormat.parseHeader(second).first)
        assertTrue("line 2" in second)
    }

    @Test fun headerParsing() {
        val (outcome, started) = InstallLogFormat.parseHeader(patchLog())
        assertEquals(RunOutcome.PATCHED, outcome)
        assertEquals("1970-01-01 00:00:00 +0000", started)
        assertEquals(null to null, InstallLogFormat.parseHeader("garbage"))
        // A log without an outcome line gets one.
        assertTrue(InstallLogFormat.setOutcome("Title\nStarted: x", RunOutcome.FAILED).startsWith("Title\nOutcome: Failed"))
    }

    @Test fun storeWritesListsNewestFirstAndPrunes() {
        val store = InstallLogStore(File(tmp.root, "logs"), keep = 3)
        assertTrue(store.list().isEmpty())
        for (id in 1L..5L) store.write(id, InstallLogFormat.setOutcome(patchLog(), if (id == 5L) RunOutcome.INSTALLED else RunOutcome.FAILED))
        File(store.dir, "notes.txt").writeText("not a log")
        File(store.dir, "install-9.log.tmp").writeText("half")
        assertEquals(listOf(5L, 4L, 3L, 2L, 1L), store.list().map { it.id })
        assertEquals(RunOutcome.INSTALLED, store.list().first().outcome)
        assertEquals(2, store.prune())
        assertEquals(listOf(5L, 4L, 3L), store.list().map { it.id })
        assertFalse(File(store.dir, "install-9.log.tmp").exists())
        assertTrue(File(store.dir, "notes.txt").exists())
        store.write(4, "replaced")
        assertEquals("replaced", store.read(4))
        assertNull(store.read(1))
        assertEquals(3, store.deleteAll())
        assertTrue(store.list().isEmpty())
        assertTrue(File(store.dir, "notes.txt").exists())
    }

    @Test fun naming() {
        assertEquals(42L, InstallLogStore.idOf("install-42.log"))
        assertNull(InstallLogStore.idOf("install-x.log"))
        assertNull(InstallLogStore.idOf("install-0.log"))
        assertNull(InstallLogStore.idOf("other-42.log"))
        assertEquals(12L, InstallLogStore.newId(10) { it < 12 })
        assertEquals(1L, InstallLogStore.newId(-3) { false })
    }

    @Test fun shareCapKeepsStartAndEnd() {
        val short = "abc"
        assertEquals(short, ShareText.cap(short))
        val text = (1..20_000).joinToString("\n") { "line $it of the log" }
        val capped = ShareText.cap(text, 10_000)
        assertTrue(capped.length <= 10_000)
        assertTrue(capped.startsWith("line 1 of the log\n"))
        assertTrue(capped.endsWith("line 20000 of the log"))
        assertTrue("characters cut to fit in a share" in capped)
        // Cuts on line boundaries.
        val before = capped.substringBefore("\n[…")
        assertTrue(before.lines().last().matches(Regex("line \\d+ of the log")))
    }

    /**
     * Run 1 was installed without the manager hearing of it, and run 2 ended before it wrote any
     * files. What Android installed belongs into run 1's log, not into the newest one.
     */
    @Test fun aResultGoesToTheLogOfTheRunThatStartedTheInstall() {
        val saved = HashMap<String, Long>()
        val ids = RunLogIds({ saved[it] ?: 0 }, { key, id -> saved[key] = id })
        assertEquals(0, ids.ofLastInstall())
        ids.started(100)
        ids.installing(100)
        assertEquals(100, ids.ofLastInstall())
        ids.started(200)
        assertEquals(100, ids.ofLastInstall())
        ids.installing(200)
        assertEquals(200, ids.ofLastInstall())
        // Saved by a manager that only remembered the newest run.
        assertEquals(300, RunLogIds({ if (it == "id") 300 else 0 }, { _, _ -> }).ofLastInstall())
    }
}
