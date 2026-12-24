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

    // ---- How the last counted start ended (Android 11+), docs/architecture.md section 5.
    //
    // A start that never sent boot.ok is counted. On Android 11 and newer the next start asks
    // Android how that process ended (ApplicationExitInfo). If it didn't crash (the user closed
    // Discord, or Android stopped it in the background), it is taken off the count again, so
    // closing Discord quickly doesn't lead to a crash-loop safe mode. On older Android, or when
    // Android can't say, the count stays as it was. Idea from Valenced's recovery tweak; written
    // for Fushicho.

    /** `ApplicationExitInfo.REASON_*` (public API since Android 11). */
    const val EXIT_UNKNOWN = 0
    const val EXIT_SELF = 1
    const val EXIT_SIGNALED = 2
    const val EXIT_CRASH = 4
    const val EXIT_CRASH_NATIVE = 5
    const val EXIT_ANR = 6
    const val EXIT_INITIALIZATION_FAILURE = 7

    /** Exit reasons by number, for the log (the ones Android 11 to 15 define). */
    private val EXIT_NAMES = listOf(
        "unknown", "exit self", "signaled", "low memory", "crash", "native crash", "ANR",
        "initialization failure", "permission change", "excessive resource usage", "user requested",
        "user stopped", "dependency died", "other", "freezer", "package state change", "package updated",
    )

    /** Signals that mean the process crashed: SIGILL, SIGTRAP, SIGABRT, SIGBUS, SIGFPE, SIGSEGV, SIGSYS. */
    private val CRASH_SIGNALS = setOf(4, 5, 6, 7, 8, 11, 31)

    /**
     * The process that made the last count: its pid, when it counted last (ms), and how many of the
     * counts are its own (each reload of Discord's JavaScript before `boot.ok` counts too).
     */
    data class StartRecord(val pid: Int, val at: Long, val starts: Int = 1)

    /** What Android recorded about how a process ended. */
    data class ExitInfo(val reason: Int, val status: Int, val timestamp: Long)

    enum class LastStart { CRASHED, NOT_A_CRASH, UNKNOWN }

    /** Where exit reasons come from (Android's ActivityManager in the loader; fakes in tests). */
    interface ExitSource {
        /** This process's pid, or null when unknown. */
        fun myPid(): Int?
        fun now(): Long
        /** How process [pid] of this app ended. */
        fun lastExit(pid: Int): ExitAnswer
    }

    sealed class ExitAnswer {
        /** Can't ask yet (no Context so early in the start); ask again later in this process. */
        object NotYet : ExitAnswer()
        /** Can't ask at all (Android 10 or older, or the call failed): the old rule applies. */
        data class Unsupported(val why: String) : ExitAnswer()
        /** Android's answer; null when it has nothing for that pid. */
        data class Found(val info: ExitInfo?) : ExitAnswer()
    }

    /** No exit reasons: every counted start stays counted (the rule before Android 11). */
    object NoExitSource : ExitSource {
        override fun myPid(): Int? = null
        override fun now(): Long = System.currentTimeMillis()
        override fun lastExit(pid: Int): ExitAnswer = ExitAnswer.Unsupported("no exit reasons")
    }

    /** `"1234 1765000000123"`, or `"1234 1765000000123 x2"` for a process that counted twice. */
    fun formatStartRecord(r: StartRecord): String = "${r.pid} ${r.at}" + if (r.starts > 1) " x${r.starts}" else ""

    /** The record written by [formatStartRecord], or null for anything else. */
    fun parseStartRecord(text: String?): StartRecord? {
        val parts = text?.trim()?.split(' ') ?: return null
        if (parts.size !in 2..3) return null
        val pid = parts[0].toIntOrNull() ?: return null
        val at = parts[1].toLongOrNull() ?: return null
        val starts = if (parts.size == 3) parts[2].takeIf { it.startsWith("x") }?.drop(1)?.toIntOrNull() ?: return null else 1
        return if (pid > 0 && at >= 0 && starts > 0) StartRecord(pid, at, starts) else null
    }

    /** A crash (counts), not a crash (doesn't), or null when the reason doesn't say. */
    fun isCrash(info: ExitInfo): Boolean? = when (info.reason) {
        EXIT_UNKNOWN -> null
        EXIT_CRASH, EXIT_CRASH_NATIVE, EXIT_ANR, EXIT_INITIALIZATION_FAILURE -> true
        EXIT_SIGNALED -> info.status in CRASH_SIGNALS
        EXIT_SELF -> info.status != 0
        else -> false
    }

    /**
     * How the counted start [record] ended, from [info] (Android's answer for its pid). An answer
     * older than the start belongs to an earlier process that had the same pid: unknown.
     */
    fun lastStart(record: StartRecord, info: ExitInfo?): LastStart {
        if (info == null || info.timestamp < record.at - CLOCK_SLACK_MS) return LastStart.UNKNOWN
        return when (isCrash(info)) {
            true -> LastStart.CRASHED
            false -> LastStart.NOT_A_CRASH
            null -> LastStart.UNKNOWN
        }
    }

    /** Allowed difference between this app's clock and Android's record of the same moment. */
    const val CLOCK_SLACK_MS = 5_000L

    /** The count once the last counted process is known: when it didn't crash, its [starts] are taken off. */
    fun settle(count: Int, last: LastStart, starts: Int = 1): Int =
        if (last == LastStart.NOT_A_CRASH) (count - starts).coerceAtLeast(0) else count

    /** `crash (status 0)`, `user requested`, `signaled (signal 9)`, `reason 42`. */
    fun describeExit(info: ExitInfo): String {
        val name = EXIT_NAMES.getOrNull(info.reason) ?: "reason ${info.reason}"
        return when (info.reason) {
            EXIT_SIGNALED -> "$name (signal ${info.status})"
            EXIT_SELF -> "$name (status ${info.status})"
            else -> name
        }
    }
}
