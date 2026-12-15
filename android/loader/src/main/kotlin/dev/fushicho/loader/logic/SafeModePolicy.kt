package dev.fushicho.loader.logic

/**
 * Crash-loop protection (docs/architecture.md section 5), pure decision logic.
 *
 * The counter counts injections that were not followed by `boot.ok`. When an injection would
 * make it reach [THRESHOLD], that boot runs in safe mode (reason "crash-loop") and the counter
 * goes back to 0. A user-chosen safe mode also resets the counter (no core runs, so no
 * `boot.ok` can arrive).
 */
object SafeModePolicy {
    const val THRESHOLD = 3
    const val REASON_CRASH_LOOP = "crash-loop"
    const val REASON_USER = "user"

    data class Decision(val safeMode: Boolean, val reason: String?, val newCount: Int)

    /** Missing, empty, negative or unreadable counter files count as 0. */
    fun parseCount(text: String?): Int {
        val n = text?.trim()?.toIntOrNull() ?: return 0
        return if (n < 0) 0 else n
    }

    fun decide(userSafeMode: Boolean, count: Int): Decision = when {
        userSafeMode -> Decision(true, REASON_USER, 0)
        count >= THRESHOLD - 1 -> Decision(true, REASON_CRASH_LOOP, 0)
        else -> Decision(false, null, count + 1)
    }
}
