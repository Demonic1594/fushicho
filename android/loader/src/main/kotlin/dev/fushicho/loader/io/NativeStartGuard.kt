package dev.fushicho.loader.io

import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.NativeTweakGuard
import dev.fushicho.loader.logic.SafeModePolicy
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The native tweaks' start guard (docs/architecture.md section 7), kept in `home/native-pending`.
 *
 * [begin] counts a start that applies native tweaks; [confirm] clears the count once the start
 * proved it survived them: Discord's bundle began loading, or the process stayed up for
 * [NativeTweakGuard.CONFIRM_AFTER_MS] (Discord's process also starts in the background, for a
 * push notification or a sync job, without ever loading its bundle; such a start must not count).
 * So the count only grows when the process died soon after start, before its bundle loaded.
 *
 * A background process often doesn't get that far without anything being wrong: Android freezes
 * it after about 10 s and may stop it while it is frozen. `home/native-start` names the process
 * that counted last, and the next one asks [exits] how it ended; if it didn't crash, its count is
 * taken off again (Android 11+, the same rule as [BootGuard]).
 */
class NativeStartGuard(
    private val pending: CounterFile,
    private val exits: SafeModePolicy.ExitSource = SafeModePolicy.NoExitSource,
) {
    private val startFile = File(pending.file.absoluteFile.parentFile, "native-start")
    private val confirmed = AtomicBoolean(false)

    /**
     * At process start: the reason to skip the native tweaks for this start, or null. A start
     * that applies them is counted until [confirm].
     */
    fun begin(bootCount: Int): String? {
        val count = settled(pending.read())
        val skip = NativeTweakGuard.skipReason(count, bootCount)
        if (skip == null) {
            pending.write(count + 1)
            writeRecord()
        }
        return skip
    }

    /** This start survived its native tweaks: clears the count. True only for the first call. */
    fun confirm(): Boolean {
        if (!confirmed.compareAndSet(false, true)) return false
        pending.write(0)
        startFile.delete()
        return true
    }

    /** [count] without the last start, if Android says that one didn't crash. */
    private fun settled(count: Int): Int = try {
        val record = if (count > 0 && startFile.isFile) SafeModePolicy.parseStartRecord(startFile.readText(Charsets.UTF_8)) else null
        val answer = record?.let { exits.lastExit(it.pid) }
        startFile.delete()
        if (record == null || answer !is SafeModePolicy.ExitAnswer.Found) {
            count
        } else {
            val now = SafeModePolicy.settle(count, SafeModePolicy.lastStart(record, answer.info))
            val how = answer.info?.let { SafeModePolicy.describeExit(it) } ?: "Android has no record of it"
            Logger.i("native tweaks: the last start (pid ${record.pid}) stopped before Discord loaded: $how ($count -> $now)")
            if (now != count) pending.write(now)
            now
        }
    } catch (t: Throwable) {
        Logger.w("native tweaks: could not check how the last start ended", t)
        count
    }

    private fun writeRecord() {
        val pid = exits.myPid() ?: return
        try {
            AtomicFiles.writeText(startFile, SafeModePolicy.formatStartRecord(SafeModePolicy.StartRecord(pid, exits.now())), sync = false)
        } catch (t: Throwable) {
            Logger.w("Could not write ${startFile.name}", t)
        }
    }
}
