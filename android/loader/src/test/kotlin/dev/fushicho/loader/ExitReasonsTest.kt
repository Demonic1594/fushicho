package dev.fushicho.loader

import dev.fushicho.loader.io.BootGuard
import dev.fushicho.loader.io.CounterFile
import dev.fushicho.loader.io.NativeStartGuard
import dev.fushicho.loader.logic.LogSink
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.SafeModePolicy
import dev.fushicho.loader.logic.SafeModePolicy.ExitAnswer
import dev.fushicho.loader.logic.SafeModePolicy.ExitInfo
import dev.fushicho.loader.logic.SafeModePolicy.LastStart
import dev.fushicho.loader.logic.SafeModePolicy.StartRecord
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class ExitReasonsTest {
    @get:Rule val tmp = TemporaryFolder()

    // --- pure logic ---

    @Test fun crashReasons() {
        fun crash(reason: Int, status: Int = 0) = SafeModePolicy.isCrash(ExitInfo(reason, status, 0))
        assertEquals(true, crash(SafeModePolicy.EXIT_CRASH))
        assertEquals(true, crash(SafeModePolicy.EXIT_CRASH_NATIVE))
        assertEquals(true, crash(SafeModePolicy.EXIT_ANR))
        assertEquals(true, crash(SafeModePolicy.EXIT_INITIALIZATION_FAILURE))
        // Killed by a crash signal (SIGSEGV, SIGABRT) or by SIGKILL/SIGTERM.
        assertEquals(true, crash(SafeModePolicy.EXIT_SIGNALED, 11))
        assertEquals(true, crash(SafeModePolicy.EXIT_SIGNALED, 6))
        assertEquals(false, crash(SafeModePolicy.EXIT_SIGNALED, 9))
        assertEquals(false, crash(SafeModePolicy.EXIT_SIGNALED, 15))
        // System.exit(0) is on purpose; another status is not.
        assertEquals(false, crash(SafeModePolicy.EXIT_SELF, 0))
        assertEquals(true, crash(SafeModePolicy.EXIT_SELF, 10))
        // The user closing Discord, Android stopping it, other reasons: not crashes.
        for (r in listOf(3, 8, 9, 10, 11, 12, 13, 14, 15, 16, 99)) assertEquals("reason $r", false, crash(r))
        assertNull(crash(SafeModePolicy.EXIT_UNKNOWN))
    }

    @Test fun lastStartChecksTheRecordIsNotOlderThanTheStart() {
        val record = StartRecord(1234, 100_000)
        assertEquals(LastStart.NOT_A_CRASH, SafeModePolicy.lastStart(record, ExitInfo(10, 0, 160_000)))
        assertEquals(LastStart.CRASHED, SafeModePolicy.lastStart(record, ExitInfo(4, 0, 160_000)))
        assertEquals(LastStart.UNKNOWN, SafeModePolicy.lastStart(record, null))
        assertEquals(LastStart.UNKNOWN, SafeModePolicy.lastStart(record, ExitInfo(0, 0, 160_000)))
        // An exit of an earlier process with the same pid.
        assertEquals(LastStart.UNKNOWN, SafeModePolicy.lastStart(record, ExitInfo(10, 0, 50_000)))
        // A little clock difference is allowed.
        assertEquals(LastStart.NOT_A_CRASH, SafeModePolicy.lastStart(record, ExitInfo(10, 0, 98_000)))
    }

    @Test fun settleTakesOnlyANonCrashOff() {
        assertEquals(1, SafeModePolicy.settle(2, LastStart.NOT_A_CRASH))
        assertEquals(0, SafeModePolicy.settle(1, LastStart.NOT_A_CRASH))
        assertEquals(0, SafeModePolicy.settle(0, LastStart.NOT_A_CRASH))
        assertEquals(2, SafeModePolicy.settle(2, LastStart.CRASHED))
        assertEquals(2, SafeModePolicy.settle(2, LastStart.UNKNOWN))
    }

    @Test fun startRecords() {
        val r = StartRecord(4321, 1_765_000_000_123)
        assertEquals(r, SafeModePolicy.parseStartRecord(SafeModePolicy.formatStartRecord(r)))
        assertEquals(r, SafeModePolicy.parseStartRecord(" 4321 1765000000123\n"))
        for (bad in listOf(null, "", "4321", "x 1", "0 5", "-3 5", "1 -5", "1 2 3")) assertNull(bad, SafeModePolicy.parseStartRecord(bad))
    }

    @Test fun exitDescriptions() {
        assertEquals("user requested", SafeModePolicy.describeExit(ExitInfo(10, 0, 0)))
        assertEquals("signaled (signal 9)", SafeModePolicy.describeExit(ExitInfo(2, 9, 0)))
        assertEquals("exit self (status 0)", SafeModePolicy.describeExit(ExitInfo(1, 0, 0)))
        assertEquals("native crash", SafeModePolicy.describeExit(ExitInfo(5, 0, 0)))
        assertEquals("reason 42", SafeModePolicy.describeExit(ExitInfo(42, 0, 0)))
    }

    // --- BootGuard with a fake Android ---

    /** A fake: processes get pids 100, 101, ...; [exits] says how each ended. */
    private class FakeAndroid : SafeModePolicy.ExitSource {
        var pid = 100
        var clock = 1_000_000L
        val exits = HashMap<Int, ExitInfo>()
        var answer: ((Int) -> ExitAnswer)? = null
        val asked = ArrayList<Int>()
        override fun myPid(): Int = pid
        override fun now(): Long = clock
        override fun lastExit(pid: Int): ExitAnswer {
            asked += pid
            return answer?.invoke(pid) ?: ExitAnswer.Found(exits[pid])
        }

        /** The current process ends with [reason]; the next one starts. */
        fun end(reason: Int, status: Int = 0) {
            clock += 3_000
            exits[pid] = ExitInfo(reason, status, clock)
            pid++
            clock += 1_000
        }
    }

    private fun withLog(block: () -> Unit): List<String> {
        val lines = ArrayList<String>()
        val before = Logger.sink
        Logger.sink = LogSink { level, message, _ -> lines += "$level $message" }
        try {
            block()
        } finally {
            Logger.sink = before
        }
        return lines
    }

    /** One process: a new BootGuard over the same files, as the loader makes one per process. */
    private fun process(android: FakeAndroid) = BootGuard(File(tmp.root, "home/boot-count"), android)

    @Test fun closingDiscordBeforeItBootsNeverLeadsToSafeMode() {
        val android = FakeAndroid()
        repeat(6) {
            val guard = process(android)
            assertFalse(guard.onInject(false).safeMode)
            android.end(10) // the user closes Discord before boot.ok
        }
        assertEquals(0, process(android).readCount())
    }

    @Test fun crashesStillLeadToSafeMode() {
        val android = FakeAndroid()
        assertFalse(process(android).onInject(false).safeMode)
        android.end(SafeModePolicy.EXIT_CRASH)
        assertFalse(process(android).onInject(false).safeMode)
        android.end(SafeModePolicy.EXIT_CRASH_NATIVE)
        val third = process(android).onInject(false)
        assertTrue(third.safeMode)
        assertEquals("crash-loop", third.reason)
    }

    /** For the core's search for a bad plugin: only a crash Android confirms, told to one start. */
    @Test fun tellsOnceThatTheLastStartCrashed() {
        val android = FakeAndroid()
        val first = process(android)
        first.onInject(false)
        assertFalse(first.takeCrash())
        android.end(SafeModePolicy.EXIT_CRASH)
        val second = process(android)
        second.onInject(false)
        assertTrue(second.takeCrash())
        second.onInject(false) // a reload in the same process
        assertFalse(second.takeCrash())
        android.end(10) // closed by the user
        val third = process(android)
        third.onInject(false)
        assertFalse(third.takeCrash())
        android.answer = { ExitAnswer.Unsupported("Android before 11") }
        android.end(SafeModePolicy.EXIT_CRASH)
        val fourth = process(android)
        fourth.onInject(false)
        assertFalse(fourth.takeCrash())
    }

    @Test fun aCloseBetweenCrashesTakesOnlyThatStartOff() {
        val android = FakeAndroid()
        process(android).onInject(false)
        android.end(SafeModePolicy.EXIT_CRASH)
        process(android).onInject(false)
        android.end(10) // closed by the user: 2 -> 1, then this start makes it 2
        assertFalse(process(android).onInject(false).safeMode)
        android.end(SafeModePolicy.EXIT_ANR)
        assertTrue(process(android).onInject(false).safeMode)
    }

    @Test fun olderAndroidKeepsTheOldRule() {
        val android = FakeAndroid().apply { answer = { ExitAnswer.Unsupported("Android before 11") } }
        val log = withLog {
            process(android).onInject(false)
            android.end(10)
            process(android).onInject(false)
            android.end(10)
            assertTrue(process(android).onInject(false).safeMode)
        }
        assertTrue(log.any { it.contains("boot guard:") && it.contains("Android before 11") && it.contains("so it counts (1)") })
    }

    @Test fun noRecordOrUnknownReasonKeepsTheCount() {
        val android = FakeAndroid()
        process(android).onInject(false)
        android.pid++ // died with nothing recorded by Android
        process(android).onInject(false)
        android.end(SafeModePolicy.EXIT_UNKNOWN)
        assertTrue(process(android).onInject(false).safeMode)
    }

    @Test fun withoutAContextYetItAsksAgainLaterInTheSameProcess() {
        val android = FakeAndroid()
        process(android).onInject(false)
        android.end(10)
        var ready = false
        android.answer = { if (ready) ExitAnswer.Found(android.exits[it]) else ExitAnswer.NotYet }
        val guard = process(android)
        assertEquals(1, guard.readCount()) // at process start: no Context, count as it is
        ready = true
        val log = withLog { assertEquals(SafeModePolicy.Decision(false, null, 1), guard.onInject(false)) }
        assertTrue(log.single { it.contains("boot guard:") }.contains("it ended with: user requested, not a crash, so it doesn't count (1 -> 0)"))
        assertEquals(listOf(100, 100), android.asked)
        // Settled once: later reads don't ask again.
        guard.readCount()
        assertEquals(2, android.asked.size)
    }

    @Test fun aReloadInTheSameProcessIsNotSettledAgainstItself() {
        val android = FakeAndroid()
        val guard = process(android)
        guard.onInject(false)
        guard.onInject(false) // a React reload before boot.ok
        assertEquals(2, guard.readCount())
        assertTrue(android.asked.isEmpty())
    }

    @Test fun bootOkAndSafeModeNeedNoQuestion() {
        val android = FakeAndroid()
        val first = process(android)
        first.onInject(false)
        first.markOk()
        android.end(10)
        process(android).onInject(false)
        assertTrue(android.asked.isEmpty())
        assertTrue(File(tmp.root, "home/boot-start").isFile)
        android.end(10)
        // User safe mode resets the count and drops the record.
        process(android).onInject(true)
        assertFalse(File(tmp.root, "home/boot-start").exists())
    }

    @Test fun anUncountableStartLeavesEarlierOnesSettledOnce() {
        val android = FakeAndroid()
        process(android).onInject(false)
        android.end(SafeModePolicy.EXIT_CRASH)
        process(android).onInject(false) // count 2
        android.end(10)
        // No bridge this start: count settles to 1 and stays.
        assertFalse(process(android).onInject(false, countable = false).safeMode)
        android.end(10)
        // The uncountable start left no record, so nothing is taken off twice.
        assertEquals(1, process(android).readCount())
    }

    @Test fun reloadsInAProcessThatDidNotCrashAllComeOff() {
        val android = FakeAndroid()
        repeat(4) {
            val guard = process(android)
            assertFalse("start $it", guard.onInject(false).safeMode)
            assertFalse("reload in start $it", guard.onInject(false).safeMode) // before boot.ok
            android.end(10) // closed by the user
        }
        assertEquals(0, process(android).readCount())
    }

    @Test fun anEarlierProcessWithThisPidIsSettledToo() {
        val android = FakeAndroid()
        process(android).onInject(false)
        android.end(10)
        android.pid = 100 // the phone restarted and Discord got the same pid
        assertEquals(0, process(android).readCount())
    }

    @Test fun startRecordsOfAProcessThatCountedMoreThanOnce() {
        val r = StartRecord(4321, 1_765_000_000_123, starts = 2)
        assertEquals("4321 1765000000123 x2", SafeModePolicy.formatStartRecord(r))
        assertEquals(r, SafeModePolicy.parseStartRecord("4321 1765000000123 x2"))
        for (bad in listOf("1 2 x", "1 2 x0", "1 2 x-1", "1 2 x2 3")) assertNull(bad, SafeModePolicy.parseStartRecord(bad))
    }

    // --- The native tweaks' start guard with a fake Android ---

    private fun nativeGuard(android: FakeAndroid) = NativeStartGuard(CounterFile(File(tmp.root, "home/native-pending")), android)

    @Test fun backgroundStartsStoppedByAndroidDoNotSkipTheNativeTweaks() {
        val android = FakeAndroid()
        repeat(5) {
            // Started for a push notification, then frozen and stopped by Android before the 20 s are over.
            assertNull("start $it", nativeGuard(android).begin(0))
            android.end(3) // low memory
        }
    }

    @Test fun startsThatCrashStillSkipTheNativeTweaks() {
        val android = FakeAndroid()
        assertNull(nativeGuard(android).begin(0))
        android.end(SafeModePolicy.EXIT_CRASH)
        assertNull(nativeGuard(android).begin(0))
        android.end(SafeModePolicy.EXIT_CRASH_NATIVE)
        assertTrue(nativeGuard(android).begin(0)!!.contains("stopped 2 times in a row"))
        // The start that skipped them wasn't counted, so how it ends takes nothing off.
        android.end(10)
        assertTrue(nativeGuard(android).begin(0) != null)
    }

    @Test fun withoutAnAnswerTheNativeGuardKeepsCounting() {
        val android = FakeAndroid().apply { answer = { ExitAnswer.NotYet } }
        repeat(2) {
            assertNull(nativeGuard(android).begin(0))
            android.end(3)
        }
        assertTrue(nativeGuard(android).begin(0) != null)
    }
}
