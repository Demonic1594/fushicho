package dev.fushicho.loader.logic

/**
 * The decisions behind "Restart Discord" (docs/architecture.md, "Reload and restart"), kept free
 * of Android classes so they can be tested on the JVM.
 *
 * A relaunch asks Android for Discord's launcher activity in a new task and ends this process at
 * once, on the main thread, before the old activity has even paused. Android then still holds the
 * new activity, which never ran in this process, and starts a fresh process for it. Ending the
 * process later (after the new activity was created in it) takes the new activity down with it,
 * and Discord just closes: what the old 300 ms delay did.
 *
 * Android lets an app start an activity only while it is in the foreground, so a relaunch is tried
 * only then. Otherwise the caller chose what happens: [IfCannotReopen.FAIL] leaves Discord running
 * and reports why (the core then reloads instead, for JavaScript-only changes), and
 * [IfCannotReopen.CLOSE] closes Discord after [CLOSE_DELAY_MS], so the core can first tell the user
 * to open it again.
 */
object RestartPlan {
    /** `Intent.FLAG_ACTIVITY_NEW_TASK`. */
    const val FLAG_ACTIVITY_NEW_TASK = 0x10000000

    /** `Intent.FLAG_ACTIVITY_CLEAR_TASK`. */
    const val FLAG_ACTIVITY_CLEAR_TASK = 0x00008000

    /** Flags of the relaunch intent: a new task that replaces Discord's old one. */
    const val RELAUNCH_FLAGS = FLAG_ACTIVITY_NEW_TASK or FLAG_ACTIVITY_CLEAR_TASK

    /** `RunningAppProcessInfo.IMPORTANCE_VISIBLE`: at or below it, the app has a visible window. */
    const val IMPORTANCE_VISIBLE = 200

    /**
     * `RunningAppProcessInfo.IMPORTANCE_FOREGROUND_SERVICE`: only a service runs in the foreground
     * (Discord during a call), without a visible window, although the number is below [IMPORTANCE_VISIBLE].
     */
    const val IMPORTANCE_FOREGROUND_SERVICE = 125

    /** How long a close-only restart waits, so the bridge reply and the core's toast get out first. */
    const val CLOSE_DELAY_MS = 1500L

    /** How long the bridge waits for the main thread to start the relaunch before answering. */
    const val MAIN_THREAD_WAIT_MS = 3000L

    const val REOPENING = "reopening"
    const val CLOSING = "closing"

    enum class IfCannotReopen { FAIL, CLOSE }

    sealed class Action {
        /** Start the launcher activity and end this process right away. */
        object Relaunch : Action()

        /** End this process after [CLOSE_DELAY_MS] without starting anything; the user reopens Discord. */
        data class CloseOnly(val reason: String) : Action()

        /** Leave Discord running and report [reason]. */
        data class Refuse(val reason: String) : Action()
    }

    /**
     * `app.restart`'s arguments: none (cores before reload existed: close when Discord can't reopen,
     * as before) or `{ ifCannotReopen: "fail" | "close" }`.
     */
    fun options(args: List<Any?>): IfCannotReopen {
        if (args.isEmpty()) return IfCannotReopen.CLOSE
        require(args.size == 1) { "app.restart expects no arguments or ({ ifCannotReopen }), got ${args.size}" }
        val map = args[0] as? Map<*, *> ?: throw IllegalArgumentException("app.restart expects an object")
        return when (val v = map["ifCannotReopen"]) {
            null, "close" -> IfCannotReopen.CLOSE
            "fail" -> IfCannotReopen.FAIL
            else -> throw IllegalArgumentException("ifCannotReopen must be \"fail\" or \"close\", got $v")
        }
    }

    /** Why Android would not start Discord's activity now, or null when a relaunch can be tried. */
    fun obstacle(importance: Int?, hasLauncher: Boolean): String? = when {
        !hasLauncher -> "Discord has no launcher activity"
        // Unknown importance: try, as before.
        importance != null && (importance > IMPORTANCE_VISIBLE || importance == IMPORTANCE_FOREGROUND_SERVICE) -> "Discord is not in the foreground (importance $importance)"
        else -> null
    }

    fun decide(importance: Int?, hasLauncher: Boolean, ifCannotReopen: IfCannotReopen): Action {
        val why = obstacle(importance, hasLauncher) ?: return Action.Relaunch
        return afterFailure(why, ifCannotReopen)
    }

    /** What to do when the relaunch can't be made (refused up front, or startActivity threw). */
    fun afterFailure(reason: String, ifCannotReopen: IfCannotReopen): Action =
        if (ifCannotReopen == IfCannotReopen.CLOSE) Action.CloseOnly(reason) else Action.Refuse(reason)

    /** The bridge's answer for an action that goes ahead. */
    fun answer(action: Action): String = when (action) {
        Action.Relaunch -> REOPENING
        is Action.CloseOnly -> CLOSING
        is Action.Refuse -> throw IllegalStateException("Discord can't reopen by itself: ${action.reason}")
    }
}
