package dev.fushicho.loader.io

import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.SafeModePolicy
import java.io.File

/** File-backed crash-loop counter (`home/boot-count`), see [SafeModePolicy]. */
class BootGuard(val counterFile: File) {
    @Volatile
    var lastDecision: SafeModePolicy.Decision = SafeModePolicy.Decision(false, null, 0)
        private set

    @Synchronized
    fun readCount(): Int = try {
        SafeModePolicy.parseCount(if (counterFile.isFile) counterFile.readText(Charsets.UTF_8) else null)
    } catch (t: Throwable) {
        Logger.w("Could not read ${counterFile.name}", t)
        0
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
        writeCount(0)
    }

    private fun writeCount(count: Int) {
        try {
            AtomicFiles.writeText(counterFile, count.toString())
        } catch (t: Throwable) {
            Logger.w("Could not write ${counterFile.name}; crash-loop protection may not work", t)
        }
    }
}
