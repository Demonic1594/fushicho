package dev.fushicho.loader.logic

/**
 * Pure logic behind the loader's native recovery (Recovery.kt, docs/install.md "If Discord won't
 * start"): the launcher shortcut, the two-finger hold on Discord's first screen and the notice
 * shown when a start is in safe mode. None of it needs Fushicho's JavaScript to work.
 */
object RecoveryLogic {
    /** The id of the dynamic launcher shortcut (long-press Discord's icon). */
    const val SHORTCUT_ID = "fushicho-safe-mode"
    const val SHORTCUT_LABEL = "Fushicho safe mode"

    /** The shortcut's intent action; Discord itself never sees it (it is replaced by MAIN). */
    const val ACTION_SAFE_MODE = "dev.fushicho.action.SAFE_MODE"

    /** How long after Discord's first screen opens a two-finger hold can begin. */
    const val HOLD_WINDOW_MS = 5000L

    /** How long two fingers must stay down. */
    const val HOLD_MS = 3000L

    /** When the "keep holding" hint shows during a hold. */
    const val HINT_MS = 1500L

    /** `config.plugins.turnOffAll`: the core turns off every plugin it sees at the next normal start. */
    const val TURN_OFF_ALL = "turnOffAll"

    /** The rows of the recovery dialog, in order. */
    enum class Choice(val label: String) {
        RELOAD("Reload"),
        SAFE_MODE("Start in safe mode"),
        PLUGINS_OFF("Turn off all plugins"),
    }

    /** `MotionEvent` action values (Android's own numbers; checked in the tests). */
    const val ACTION_UP = 1
    const val ACTION_CANCEL = 3
    const val ACTION_POINTER_DOWN = 5
    const val ACTION_POINTER_UP = 6

    /** Whether [action] is the launcher shortcut's. */
    fun isSafeModeIntent(action: String?): Boolean = action == ACTION_SAFE_MODE

    /** `Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY`: Android starts the screen again from the recent apps. */
    const val FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY = 0x00100000

    /**
     * Whether a screen created with this intent means a tap on the shortcut just now. Android keeps
     * the intent that first started a screen and hands it over again when it recreates the screen:
     * after a rotation, or when the user returns after Android stopped Discord. That is no new
     * request: the user may have left safe mode since.
     *
     * @param restored the screen is created with saved state, so it existed before.
     */
    fun isNewSafeModeRequest(action: String?, restored: Boolean, flags: Int): Boolean =
        isSafeModeIntent(action) && !restored && (flags and FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0

    /** A copy of [config] with `safeMode` set to [on]. */
    fun withSafeMode(config: Map<String, Any?>, on: Boolean): MutableMap<String, Any?> {
        val copy = ConfigModel.normalize(config).config
        copy[ConfigModel.SAFE_MODE] = on
        return copy
    }

    /** A copy of [config] that asks the core to turn every plugin off at the next normal start. */
    fun withAllPluginsOff(config: Map<String, Any?>): MutableMap<String, Any?> {
        val copy = ConfigModel.normalize(config).config
        @Suppress("UNCHECKED_CAST")
        val plugins = (copy[ConfigModel.PLUGINS] as Map<String, Any?>).toMutableMap()
        plugins[TURN_OFF_ALL] = true
        copy[ConfigModel.PLUGINS] = plugins
        return copy
    }

    /** What the safe-mode notice says, and what its button does. */
    data class Notice(val title: String, val message: String, val leaveLabel: String, val clearsUserFlag: Boolean)

    /** The notice for a start in safe mode with this reason (see [SafeModePolicy]). */
    fun notice(reason: String?): Notice {
        val off = "Plugins and Fushicho's JavaScript tweaks are off for this start."
        return when (reason) {
            SafeModePolicy.REASON_CRASH_LOOP -> Notice(
                "Started in safe mode",
                "Discord did not finish starting ${SafeModePolicy.THRESHOLD - 1} times in a row, so Fushicho started it in safe mode. $off",
                "Leave safe mode",
                clearsUserFlag = false,
            )
            SafeModePolicy.REASON_CONFIG_UNREADABLE -> Notice(
                "Started in safe mode",
                "Fushicho could not read its settings file (config.json), so it started Discord in safe mode and won't save settings. $off",
                "Try again",
                clearsUserFlag = false,
            )
            SafeModePolicy.REASON_USER -> Notice(
                "Started in safe mode",
                "Fushicho safe mode is on, so it stays on after a restart until you leave it. $off",
                "Leave safe mode",
                clearsUserFlag = true,
            )
            else -> Notice(
                "Started in safe mode",
                "Fushicho started Discord in safe mode (${reason ?: "no reason given"}). $off",
                "Leave safe mode",
                clearsUserFlag = false,
            )
        }
    }

    /**
     * Tracks the two-finger hold. Fed every touch event on Discord's first screen while the
     * window is open; says when to arm or cancel the hold timer and when the hook can go.
     */
    class TwoFingerHold(private val openedAt: Long) {
        /** True while two fingers are down and the timer runs. */
        var armed = false
            private set

        enum class Step { NONE, ARM, CANCEL }

        fun onTouch(actionMasked: Int, pointerCount: Int, now: Long): Step = when {
            actionMasked == ACTION_POINTER_DOWN && pointerCount == 2 && !armed && now - openedAt <= HOLD_WINDOW_MS -> {
                armed = true
                Step.ARM
            }
            !armed -> Step.NONE
            // A third finger, a finger lifted, or the gesture taken away: no recovery.
            actionMasked == ACTION_POINTER_DOWN || actionMasked == ACTION_POINTER_UP ||
                actionMasked == ACTION_UP || actionMasked == ACTION_CANCEL -> {
                armed = false
                Step.CANCEL
            }
            else -> Step.NONE
        }

        /** The timer fired: the hold is over (the dialog opens). */
        fun fired() {
            armed = false
        }

        /** Whether the touch hook can be removed: the window has closed and no hold is running. */
        fun canUnhook(now: Long): Boolean = !armed && now - openedAt > HOLD_WINDOW_MS
    }

    /**
     * A request to start in safe mode (the shortcut or the dialog) against the injections of this
     * process. The request is written to config.json first; an injection that read the config
     * before that must be redone with a reload, once per request.
     */
    class SafeModeRequests {
        private var pending = false
        /** null until Fushicho injected in this process, then whether that injection was safe mode. */
        private var lastInjectionSafe: Boolean? = null
        /** Whether that injection's safe mode came from the user's own `safeMode` setting. */
        private var lastInjectionUser = false

        /**
         * A request was saved; [alreadyOn] when the setting was on before it. Returns true when a
         * reload is needed now: the running injection is not in safe mode, or is in safe mode for
         * another reason (a crash loop), or the user turned safe mode off in Discord since. In the
         * last two cases the running core holds a copy of the config without `safeMode` and writes
         * that copy back on its next settings change, which would undo the request; after a
         * reload it holds the saved one.
         */
        @Synchronized
        fun onRequest(alreadyOn: Boolean = true): Boolean {
            // Only an injection still to come can miss the request. One made while Discord already
            // runs in the user's safe mode is done: kept, it would undo leaving safe mode later.
            pending = lastInjectionSafe == null
            return lastInjectionSafe != null && !(lastInjectionUser && alreadyOn)
        }

        /** Whether Fushicho has injected in this process yet (a reload has something to redo). */
        @Synchronized
        fun injected(): Boolean = lastInjectionSafe != null

        /**
         * Fushicho injected; [userSafeMode] when its safe mode is the user's own setting. Returns
         * true when that injection missed a request (reload once).
         */
        @Synchronized
        fun onInjected(safeMode: Boolean, userSafeMode: Boolean = safeMode): Boolean {
            lastInjectionSafe = safeMode
            lastInjectionUser = safeMode && userSafeMode
            // An injection that read the request is in the user's safe mode; any other read the
            // config before it was saved.
            val missed = pending && !lastInjectionUser
            pending = false
            return missed
        }
    }
}
