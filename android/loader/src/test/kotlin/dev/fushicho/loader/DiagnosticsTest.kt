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

    @Test fun logFileKeepsThePreviousRunAndSkipsDebug() {
        val dir = tempDir()
        val first = LogFile(dir, clock = { 0L })
        first.start("run one")
        first.write(Logger.Level.INFO, "hello", null)
        val second = LogFile(dir, clock = { 0L })
        second.start("run two")
        second.write(Logger.Level.DEBUG, "not kept", null)
        second.write(Logger.Level.ERROR, "boom", IllegalStateException("bad"))
        val previous = File(dir, LogFile.PREVIOUS).readText()
        val current = File(dir, LogFile.NAME).readText()
        assertTrue(previous.startsWith("run one\n") && previous.contains(" I hello"))
        assertTrue(current.startsWith("run two\n"))
        assertFalse(current.contains("not kept"))
        assertTrue(current.contains(" E boom") && current.contains("IllegalStateException: bad"))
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
