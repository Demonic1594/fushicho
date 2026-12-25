package dev.fushicho.loader

import dev.fushicho.loader.logic.AnalyticsUrl
import dev.fushicho.loader.logic.CrashFiles
import dev.fushicho.loader.logic.LogFile
import dev.fushicho.loader.logic.LogSink
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.TeeSink
import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DiagnosticsTest {
    private fun tempDir(): File = Files.createTempDirectory("fushicho-diag").toFile()

    @Test fun logFileHoldsSeveralStartsAndSkipsDebug() {
        val dir = tempDir()
        // A start that fails, then two that a push message makes in the background.
        for (run in 1..3) {
            val log = LogFile(dir, clock = { 0L })
            log.start("run $run")
            log.write(Logger.Level.DEBUG, "not kept", null)
            if (run == 1) log.write(Logger.Level.ERROR, "boom", IllegalStateException("bad"))
        }
        val text = File(dir, LogFile.NAME).readText()
        assertTrue(text.startsWith("run 1\n") && text.contains("\n\nrun 2\n") && text.contains("\n\nrun 3\n"))
        assertTrue(text.contains(" E boom") && text.contains("IllegalStateException: bad"))
        // The times in the lines have no date, so each start says its own.
        val date = java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss", java.util.Locale.US).format(java.util.Date(0L))
        assertEquals(3, text.split("Started: $date\n").size - 1)
        assertFalse(text.contains("not kept"))
        assertFalse(File(dir, LogFile.PREVIOUS).exists())
    }

    @Test fun aLongLogFileBecomesThePreviousOne() {
        val dir = tempDir()
        val first = LogFile(dir, maxBytes = 4000, clock = { 0L })
        first.start("run one")
        repeat(30) { first.write(Logger.Level.INFO, "line $it with some padding", null) }
        LogFile(dir, maxBytes = 4000, clock = { 0L }).start("run two")
        assertTrue(File(dir, LogFile.PREVIOUS).readText().startsWith("run one\n"))
        val current = File(dir, LogFile.NAME).readText()
        assertTrue(current.startsWith("run two\n") && !current.contains("line 1 "))
    }

    @Test fun earlierStartsCountForTheLimit() {
        val dir = tempDir()
        LogFile(dir, maxBytes = 2000, clock = { 0L }).start("x".repeat(400))
        val log = LogFile(dir, maxBytes = 2000, clock = { 0L })
        log.start("run two")
        repeat(100) { log.write(Logger.Level.INFO, "line $it with some padding", null) }
        val text = File(dir, LogFile.NAME).readText()
        assertTrue(text.length <= 2000 + LogFile.FULL_LINE.length && text.contains("\n\nrun two\n") && text.endsWith(LogFile.FULL_LINE))
    }

    @Test fun logFileStopsAtItsLimitWithOneClosingLine() {
        val dir = tempDir()
        val log = LogFile(dir, maxBytes = 200, clock = { 0L })
        log.start("h")
        repeat(50) { log.write(Logger.Level.INFO, "line $it with some padding", null) }
        val text = File(dir, LogFile.NAME).readText()
        assertTrue(text.length <= 200 + LogFile.FULL_LINE.length)
        assertEquals(1, text.split(LogFile.FULL_LINE).size - 1)
    }

    @Test fun logFileNeverThrowsWhenTheFolderCantBeMade() {
        val blocker = File(tempDir(), "file").apply { writeText("x") }
        val log = LogFile(File(blocker, "logs"))
        log.start("h")
        log.write(Logger.Level.INFO, "ignored", null)
    }

    @Test fun teeSinkKeepsGoingPastAFailingSink() {
        val got = mutableListOf<String>()
        val tee = TeeSink(LogSink { _, _, _ -> throw RuntimeException("x") }, LogSink { _, m, _ -> got.add(m) })
        tee.write(Logger.Level.INFO, "hi", null)
        assertEquals(listOf("hi"), got)
    }

    @Test fun crashFilesAreSavedAndOnlyTheNewestAreKept() {
        val dir = tempDir()
        for (i in 0 until CrashFiles.KEEP + 3) {
            assertNotNull(CrashFiles.save(dir, 1_000_000L + i * 1000, "main", RuntimeException("crash $i"), listOf("App: test")))
        }
        val files = dir.listFiles()!!.map { it.name }.sorted()
        assertEquals(CrashFiles.KEEP, files.size)
        val newest = File(dir, files.last()).readText()
        assertTrue(newest.contains("crash ${CrashFiles.KEEP + 2}") && newest.contains("Thread: main") && newest.contains("App: test"))
    }

    @Test fun crashFilesWithTheSameTimeGetDistinctNames() {
        val dir = tempDir()
        val a = CrashFiles.save(dir, 5L, "t", RuntimeException("a"), emptyList())
        val b = CrashFiles.save(dir, 5L, "t", RuntimeException("b"), emptyList())
        assertNotNull(a); assertNotNull(b)
        assertFalse(a == b)
    }

    @Test fun crashHandlerSavesThenPassesTheCrashOn() {
        val dir = tempDir()
        var passedOn: Throwable? = null
        val error = RuntimeException("uncaught")
        val handler = CrashFiles.handler(dir, { _, e -> passedOn = e }, { throw RuntimeException("header failed") }, { 42L })
        handler.uncaughtException(Thread.currentThread(), error)
        assertTrue(passedOn === error)
        assertEquals(1, dir.listFiles()!!.size)
    }

    @Test fun analyticsUrlsMatchTheCoreRule() {
        assertTrue(AnalyticsUrl.isAnalytics("https://discord.com/api/v9/science"))
        assertTrue(AnalyticsUrl.isAnalytics("https://canary.discord.com/api/metrics/v2?x=1"))
        assertTrue(AnalyticsUrl.isAnalytics("https://discordapp.com/api/v6/track"))
        assertFalse(AnalyticsUrl.isAnalytics("https://discord.com/api/v9/channels/1/messages"))
        assertTrue(AnalyticsUrl.isAnalytics("https://x@evil.com@discord.com/api/v9/science"))
        assertFalse(AnalyticsUrl.isAnalytics("https://evildiscord.com/api/v9/science"))
        assertFalse(AnalyticsUrl.isAnalytics("https://discord.com.evil.net/api/v9/science"))
        assertFalse(AnalyticsUrl.isAnalytics("/api/v9/science"))
        assertFalse(AnalyticsUrl.isAnalytics(null))
        assertEquals("discord.com/api/v9/science", AnalyticsUrl.describe("https://user@discord.com/api/v9/science?token=secret"))
    }
}
