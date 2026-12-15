package dev.fushicho.loader.logic

/**
 * Crash-loop protection (docs/architecture.md section 5), pure decision logic.
 *
 * The counter counts starts that were not followed by `boot.ok`. When a start would make it
 * reach [THRESHOLD] (that is, two unconfirmed starts in a row, then a third start), that start
 * runs in safe mode (reason "crash-loop") and the counter goes back to 0.
 *
 * In safe mode `native.js` and the PACKAGED core still run (so the user can switch safe mode off
 * from Discord); plugins and the dev core do not. A user-chosen safe mode also resets the
 * counter: the user is already in safe mode, so a crash loop has nothing further to fall back to.
 *
 * A start only counts when it can be confirmed: the bridge is installed and a core runs (see
 * [countsTowardCrashLoop]). Otherwise `boot.ok` can never arrive, and counting it would put a
 * perfectly healthy Discord into safe mode. Such a start leaves the counter as it is.
 */
object SafeModePolicy {
    const val THRESHOLD = 3
    const val REASON_CRASH_LOOP = "crash-loop"
    const val REASON_USER = "user"
    const val REASON_CONFIG_UNREADABLE = "config-unreadable"

    data class Decision(val safeMode: Boolean, val reason: String?, val newCount: Int)

    /** Missing, empty, negative or unreadable counter files count as 0. */
    fun parseCount(text: String?): Int {
        val n = text?.trim()?.toIntOrNull() ?: return 0
        return if (n < 0) 0 else n
    }

    /**
     * @param countable whether this start can send `boot.ok` (see [countsTowardCrashLoop]).
     *   User safe mode is honoured either way.
     * @param configUnreadable whether `config.json` exists but could not be read for this start.
     */
    fun decide(userSafeMode: Boolean, count: Int, countable: Boolean = true, configUnreadable: Boolean = false): Decision = when {
        userSafeMode -> Decision(true, REASON_USER, 0)
        configUnreadable -> Decision(true, REASON_CONFIG_UNREADABLE, 0)
        !countable -> Decision(false, null, count)
        count >= THRESHOLD - 1 -> Decision(true, REASON_CRASH_LOOP, 0)
        else -> Decision(false, null, count + 1)
    }

    /**
     * A start can be confirmed by `boot.ok` only when the bridge is installed and some core
     * (the dev core or the packaged one) is available to run.
     */
    fun countsTowardCrashLoop(bridgeInstalled: Boolean, devCorePath: String?, packagedCorePath: String?): Boolean =
        bridgeInstalled && (devCorePath != null || packagedCorePath != null)

    /** The core to run: the dev core only outside safe mode, otherwise the packaged core (or null). */
    fun chooseCore(devCorePath: String?, packagedCorePath: String?, safeMode: Boolean): String? =
        if (!safeMode && devCorePath != null) devCorePath else packagedCorePath
}
