package dev.fushicho.loader.io

import dev.fushicho.loader.logic.NativeTweakGuard
import java.util.concurrent.atomic.AtomicBoolean

/**
 * The native tweaks' start guard (docs/architecture.md section 7), kept in `home/native-pending`.
 *
 * [begin] counts a start that applies native tweaks; [confirm] clears the count once the start
 * proved it survived them: Discord's bundle began loading, or the process stayed up for
 * [NativeTweakGuard.CONFIRM_AFTER_MS] (Discord's process also starts in the background, for a
 * push notification or a sync job, without ever loading its bundle; such a start must not count).
 * So the count only grows when the process died soon after start, before its bundle loaded.
 */
class NativeStartGuard(private val pending: CounterFile) {
    private val confirmed = AtomicBoolean(false)

    /**
     * At process start: the reason to skip the native tweaks for this start, or null. A start
     * that applies them is counted until [confirm].
     */
    fun begin(bootCount: Int): String? {
        val count = pending.read()
        val skip = NativeTweakGuard.skipReason(count, bootCount)
        if (skip == null) pending.write(count + 1)
        return skip
    }

    /** This start survived its native tweaks: clears the count. True only for the first call. */
    fun confirm(): Boolean {
        if (!confirmed.compareAndSet(false, true)) return false
        pending.write(0)
        return true
    }
}
