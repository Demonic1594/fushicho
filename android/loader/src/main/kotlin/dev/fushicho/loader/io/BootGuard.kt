package dev.fushicho.loader.io

import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.SafeModePolicy
import java.io.File

/**
 * File-backed crash-loop counter (`home/boot-count`), see [SafeModePolicy].
 *
 * Next to it, `home/boot-start` names the process that made the last count (`<pid> <ms>`, and
 * ` x<n>` when it made n of them: a reload before `boot.ok` counts too). The first time a later
 * process reads the count, it asks [exits] how that process ended; if it didn't crash, its counts
 * are taken off (Android 11+, [SafeModePolicy.settle]).
 */
class BootGuard(
    val counterFile: File,
    private val exits: SafeModePolicy.ExitSource = SafeModePolicy.NoExitSource,
) {
    private val startFile = File(counterFile.absoluteFile.parentFile, "boot-start")

    /** Whether this process has settled the last counted start of an earlier process. */
    private var settled = false

    /** Counts this process made since the last `boot.ok`. */
    private var own = 0

    /** Whether that start crashed, as Android says; until [takeCrash]. */
    private var crashed = false

    @Volatile
    var lastDecision: SafeModePolicy.Decision = SafeModePolicy.Decision(false, null, 0)
        private set

    @Synchronized
    fun readCount(): Int {
        settlePreviousStart()
        return rawCount()
    }

    /** Whether the start before this one crashed before `boot.ok`: true once, and only when Android says so. */
    @Synchronized
    fun takeCrash(): Boolean {
        settlePreviousStart()
        return crashed.also { crashed = false }
    }

    private fun rawCount(): Int = try {
        SafeModePolicy.parseCount(if (counterFile.isFile) counterFile.readText(Charsets.UTF_8) else null)
    } catch (t: Throwable) {
        Logger.w("Could not read ${counterFile.name}", t)
        0
    }

    /**
     * Once per process: when the count is above 0 and an earlier process made the last count,
     * asks how that process ended and takes it off the count if it didn't crash. Without a
     * Context yet (very early in the start) it asks again on the next read.
     */
    private fun settlePreviousStart() {
        if (settled) return
        try {
            val count = rawCount()
            val record = readRecord()
            val me = exits.myPid()
            if (count == 0 || record == null || me == null || (record.pid == me && own > 0)) {
                settled = true
                if (record != null && count == 0) deleteRecord()
                return
            }
            when (val answer = exits.lastExit(record.pid)) {
                SafeModePolicy.ExitAnswer.NotYet -> return
                is SafeModePolicy.ExitAnswer.Unsupported -> {
                    Logger.i("boot guard: the last start (pid ${record.pid}) didn't confirm it booted; how it ended is unknown (${answer.why}), so it counts ($count)")
                }
                is SafeModePolicy.ExitAnswer.Found -> {
                    val info = answer.info
                    val last = SafeModePolicy.lastStart(record, info)
                    crashed = last == SafeModePolicy.LastStart.CRASHED
                    val newCount = SafeModePolicy.settle(count, last, record.starts)
                    val how = when {
                        info == null -> "Android has no record of how it ended"
                        last == SafeModePolicy.LastStart.UNKNOWN && SafeModePolicy.isCrash(info) != null ->
                            "Android's record (${SafeModePolicy.describeExit(info)}) is older than that start"
                        else -> "it ended with: ${SafeModePolicy.describeExit(info)}"
                    }
                    val verdict = when (last) {
                        SafeModePolicy.LastStart.CRASHED -> "a crash, so it counts ($count)"
                        SafeModePolicy.LastStart.NOT_A_CRASH -> "not a crash, so it doesn't count ($count -> $newCount)"
                        SafeModePolicy.LastStart.UNKNOWN -> "so it counts ($count)"
                    }
                    Logger.i("boot guard: the last start (pid ${record.pid}) didn't confirm it booted; $how, $verdict")
                    if (newCount != count) writeCount(newCount)
                }
            }
            settled = true
            deleteRecord()
        } catch (t: Throwable) {
            settled = true
            Logger.w("boot guard: could not check how the last start ended", t)
        }
    }

    /**
     * Called once per injection, before any script runs. [countable] is false when this start
     * can never send `boot.ok` (no bridge or no core): the counter is then left alone.
     * [configUnreadable] is true when `config.json` exists but could not be read.
     */
    @Synchronized
    fun onInject(userSafeMode: Boolean, countable: Boolean = true, configUnreadable: Boolean = false): SafeModePolicy.Decision {
        val count = readCount()
        val decision = SafeModePolicy.decide(userSafeMode, count, countable, configUnreadable)
        if (decision.newCount != count || !counterFile.isFile) writeCount(decision.newCount)
        // The process that made the last count, for the next process to settle.
        if (decision.newCount > count) {
            own++
            writeRecord()
        } else if (decision.newCount == 0) {
            own = 0
            deleteRecord()
        }
        lastDecision = decision
        if (decision.reason == SafeModePolicy.REASON_CRASH_LOOP) {
            Logger.w("Discord did not finish booting ${SafeModePolicy.THRESHOLD} times in a row: starting in safe mode")
        } else if (decision.reason == SafeModePolicy.REASON_CONFIG_UNREADABLE) {
            Logger.w("config.json could not be read: starting in safe mode, and config.json is not written in this session")
        }
        return decision
    }

    /** `boot.ok` from the core: Discord booted fine, reset the counter. */
    @Synchronized
    fun markOk() {
        own = 0
        writeCount(0)
    }

    private fun writeCount(count: Int) {
        try {
            AtomicFiles.writeText(counterFile, count.toString(), sync = false)
        } catch (t: Throwable) {
            Logger.w("Could not write ${counterFile.name}; crash-loop protection may not work", t)
        }
    }

    private fun readRecord(): SafeModePolicy.StartRecord? = try {
        if (startFile.isFile) SafeModePolicy.parseStartRecord(startFile.readText(Charsets.UTF_8)) else null
    } catch (_: Throwable) {
        null
    }

    private fun writeRecord() {
        val pid = exits.myPid() ?: return
        try {
            AtomicFiles.writeText(startFile, SafeModePolicy.formatStartRecord(SafeModePolicy.StartRecord(pid, exits.now(), own)), sync = false)
        } catch (t: Throwable) {
            Logger.w("Could not write ${startFile.name}", t)
        }
    }

    private fun deleteRecord() {
        try {
            if (startFile.exists()) startFile.delete()
        } catch (_: Throwable) {
        }
    }
}
