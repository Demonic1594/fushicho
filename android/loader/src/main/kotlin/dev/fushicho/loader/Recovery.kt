package dev.fushicho.loader

import android.app.Activity
import android.app.AlertDialog
import android.app.Instrumentation
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ShortcutInfo
import android.content.pm.ShortcutManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.MotionEvent
import android.widget.Toast
import de.robv.android.xposed.XC_MethodHook
import de.robv.android.xposed.XposedBridge
import dev.fushicho.loader.io.ConfigStore
import dev.fushicho.loader.logic.ConfigModel
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.RecoveryLogic
import dev.fushicho.loader.logic.RecoveryLogic.Choice
import dev.fushicho.loader.logic.SafeModePolicy
import java.lang.ref.WeakReference
import java.lang.reflect.Method
import kotlin.math.roundToInt

/**
 * Recovery that works when Fushicho's JavaScript (or Discord's) is broken, all in native code:
 *
 * - a dynamic launcher shortcut "Fushicho safe mode" (long-press Discord's icon), whose intent
 *   makes this or the next start a safe-mode start;
 * - a two-finger hold of [RecoveryLogic.HOLD_MS] on Discord's first screen, possible only in the
 *   first [RecoveryLogic.HOLD_WINDOW_MS] after it opens, which opens a native dialog (Reload /
 *   Start in safe mode / Turn off all plugins / Cancel). Its touch hook is removed when the
 *   window closes;
 * - a native notice when a start is in safe mode, with "Leave safe mode".
 *
 * Safe mode is the existing one: `config.json`'s `safeMode` read by [dev.fushicho.loader.io.BootGuard]
 * at injection. Every step logs one line starting with "Recovery:" and fails safe: Discord
 * carries on as if this class weren't there.
 */
class Recovery(
    private val configStore: ConfigStore,
    private val reload: () -> String,
    private val restart: () -> String,
) {
    private val main by lazy { Handler(Looper.getMainLooper()) }
    private val requests = RecoveryLogic.SafeModeRequests()

    /** Class name of Discord's launcher activity (resolved once), "" when there is none. */
    @Volatile
    private var launcherClass: String? = null

    @Volatile
    private var launcherComponent: ComponentName? = null

    /** Discord's first screen, while it exists. */
    @Volatile
    private var current: WeakReference<Activity>? = null

    @Volatile
    private var firstScreenSeen = false

    /** The screen Android is creating again from its saved state, or null. */
    @Volatile
    private var restored: WeakReference<Activity>? = null

    /** The safe-mode notice to show on Discord's screen (the reason), or null. */
    @Volatile
    private var pendingNotice: RecoveryLogic.Notice? = null

    @Volatile
    private var pendingReason: String? = null

    /** Hooks Activity.onCreate; everything else starts from Discord's first screen. */
    fun install() {
        // Android's own call, for the saved state: apps with React Native screens often pass null on
        // to Activity.onCreate instead. Runs before onCreate.
        val callOnCreate = Hooks.findMethod(Instrumentation::class.java, "callActivityOnCreate", Activity::class.java, Bundle::class.java)
        if (callOnCreate != null) {
            Hooks.before(callOnCreate, "Instrumentation.callActivityOnCreate (recovery)") { param ->
                restored = if (param.args[1] == null) null else WeakReference(param.args[0] as? Activity ?: return@before)
            }
        }
        val onCreate = Activity::class.java.getDeclaredMethod("onCreate", Bundle::class.java)
        Hooks.after(onCreate, "Activity.onCreate (recovery)") { param ->
            val activity = param.thisObject as? Activity ?: return@after
            if (isLauncher(activity)) onLauncherCreated(activity, param.args[0] != null || restored?.get() === activity)
        }
    }

    /**
     * Called for every injection (from prepareScripts, before the scripts run) with this start's
     * safe-mode decision.
     */
    fun onInjected(safeMode: Boolean, reason: String?) {
        try {
            if (requests.onInjected(safeMode, reason == SafeModePolicy.REASON_USER)) {
                Logger.w("Recovery: safe mode was asked for while this start was reading its settings; reloading once")
                saveConfig("safe mode") { RecoveryLogic.withSafeMode(it, true) }
                main.postDelayed({ reloadOrRestart("safe mode asked for during the start") }, 500)
            }
            if (safeMode) {
                pendingReason = reason
                pendingNotice = RecoveryLogic.notice(reason)
                main.post { showPendingNotice() }
            } else {
                pendingNotice = null
            }
        } catch (t: Throwable) {
            Logger.e("Recovery: could not handle this start's safe-mode state", t)
        }
    }

    // ------------------------------------------------------------------ first screen

    private fun isLauncher(activity: Activity): Boolean {
        val name = launcherClass ?: resolveLauncher(activity)
        return name.isNotEmpty() && name == activity.javaClass.name
    }

    private fun resolveLauncher(activity: Activity): String {
        val name = try {
            val pm = activity.packageManager
            val component = pm.getLaunchIntentForPackage(activity.packageName)?.component
            launcherComponent = component
            if (component == null) {
                Logger.w("Recovery: Discord has no launcher activity; recovery is off")
                ""
            } else {
                // An activity-alias names its real activity in targetActivity.
                val info = pm.getActivityInfo(component, 0)
                info.targetActivity ?: component.className
            }
        } catch (t: Throwable) {
            Logger.w("Recovery: could not find Discord's launcher activity; recovery is off", t)
            ""
        }
        launcherClass = name
        return name
    }

    private fun onLauncherCreated(activity: Activity, restored: Boolean) {
        current = WeakReference(activity)
        val first = !firstScreenSeen
        firstScreenSeen = true
        if (first) {
            step("onNewIntent hook") { hookNewIntent(activity.javaClass) }
            step("two-finger hold") { openHoldWindow(activity) }
            step("shortcut") { publishShortcutLater(activity.applicationContext) }
        }
        val intent = activity.intent
        if (RecoveryLogic.isSafeModeIntent(intent?.action)) {
            // Discord sees an ordinary launch.
            activity.intent = Intent(intent).setAction(Intent.ACTION_MAIN)
            if (RecoveryLogic.isNewSafeModeRequest(intent?.action, restored, intent?.flags ?: 0)) {
                requestSafeMode(activity, "the launcher shortcut")
            } else {
                Logger.i("Recovery: Android recreated a screen once opened by the launcher shortcut; not a new request")
            }
        }
        if (pendingNotice != null) main.post { showPendingNotice() }
    }

    /** The shortcut tapped while Discord's screen already exists (singleTask / singleTop). */
    private fun hookNewIntent(activityClass: Class<*>) {
        val method = declaredInHierarchy(activityClass, "onNewIntent", Intent::class.java)
        if (method == null) {
            Logger.w("Recovery: no onNewIntent on ${activityClass.name}; the shortcut works only when Discord's screen is created")
            return
        }
        Hooks.before(method, "${method.declaringClass.simpleName}.onNewIntent (recovery)") { param ->
            val activity = param.thisObject as? Activity ?: return@before
            if (activity.javaClass.name != launcherClass) return@before
            val intent = param.args.getOrNull(0) as? Intent ?: return@before
            if (!RecoveryLogic.isSafeModeIntent(intent.action)) return@before
            param.args[0] = Intent(intent).setAction(Intent.ACTION_MAIN)
            current = WeakReference(activity)
            requestSafeMode(activity, "the launcher shortcut")
        }
    }

    // ------------------------------------------------------------------ safe mode

    private fun requestSafeMode(activity: Activity, source: String) {
        var alreadyOn = false
        val saved = saveConfig("safe mode") {
            alreadyOn = ConfigModel.isSafeMode(it)
            RecoveryLogic.withSafeMode(it, true)
        }
        if (!saved) {
            toast(activity, "Fushicho couldn't turn safe mode on: its settings file can't be written right now.")
            return
        }
        if (requests.onRequest(alreadyOn)) {
            Logger.i("Recovery: safe mode turned on from $source; reloading Discord into it")
            toast(activity, "Fushicho: reloading in safe mode")
            main.post { reloadOrRestart("safe mode from $source") }
        } else {
            configStore.release()
            Logger.i("Recovery: safe mode turned on from $source; it applies to the start that loads next")
            toast(activity, "Fushicho safe mode is on")
        }
    }

    private fun showPendingNotice() {
        val notice = pendingNotice ?: return
        val activity = current?.get()
        if (activity == null || activity.isFinishing || activity.isDestroyed) return // shown on the next screen
        pendingNotice = null
        val reason = pendingReason
        try {
            AlertDialog.Builder(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle(notice.title)
                .setMessage(notice.message)
                .setPositiveButton(notice.leaveLabel) { _, _ -> leaveSafeMode(activity, notice) }
                .setNegativeButton("Stay") { _, _ -> Logger.i("Recovery: stayed in safe mode") }
                .show()
            Logger.i("Recovery: safe-mode notice shown (reason ${reason ?: "?"})")
        } catch (t: Throwable) {
            Logger.w("Recovery: could not show the safe-mode notice", t)
        }
    }

    private fun leaveSafeMode(activity: Activity, notice: RecoveryLogic.Notice) {
        Logger.i("Recovery: chose ${notice.leaveLabel}")
        if (notice.clearsUserFlag && !saveConfig("leaving safe mode") { RecoveryLogic.withSafeMode(it, false) }) {
            toast(activity, "Fushicho couldn't turn safe mode off: its settings file can't be written right now.")
            return
        }
        reloadOrRestart(notice.leaveLabel)
    }

    // ------------------------------------------------------------------ two-finger hold

    private fun openHoldWindow(activity: Activity) {
        val method = declaredInHierarchy(activity.javaClass, "dispatchTouchEvent", MotionEvent::class.java)
        if (method == null) {
            Logger.w("Recovery: no dispatchTouchEvent found on ${activity.javaClass.name}; two-finger hold is off")
            return
        }
        val target = WeakReference(activity)
        val hold = RecoveryLogic.TwoFingerHold(SystemClock.uptimeMillis())
        val hint = Runnable { target.get()?.let { toast(it, "Keep holding for Fushicho recovery…") } }
        val fire = Runnable {
            hold.fired()
            target.get()?.let { showRecoveryDialog(it) }
        }
        var failed = false
        val unhook: XC_MethodHook.Unhook = XposedBridge.hookMethod(method, object : XC_MethodHook() {
            override fun beforeHookedMethod(param: MethodHookParam) {
                try {
                    if (param.thisObject !== target.get()) return
                    val event = param.args[0] as? MotionEvent ?: return
                    when (hold.onTouch(event.actionMasked, event.pointerCount, SystemClock.uptimeMillis())) {
                        RecoveryLogic.TwoFingerHold.Step.ARM -> {
                            main.postDelayed(hint, RecoveryLogic.HINT_MS)
                            main.postDelayed(fire, RecoveryLogic.HOLD_MS)
                        }
                        RecoveryLogic.TwoFingerHold.Step.CANCEL -> {
                            main.removeCallbacks(hint)
                            main.removeCallbacks(fire)
                        }
                        RecoveryLogic.TwoFingerHold.Step.NONE -> Unit
                    }
                } catch (t: Throwable) {
                    if (!failed) Logger.e("Recovery: the two-finger hold check failed; Discord continues normally", t)
                    failed = true
                }
            }
        })
        Logger.i("Recovery: two-finger hold live for ${RecoveryLogic.HOLD_WINDOW_MS / 1000} s (${method.declaringClass.simpleName}.dispatchTouchEvent)")
        val close = object : Runnable {
            override fun run() {
                if (!hold.canUnhook(SystemClock.uptimeMillis())) {
                    main.postDelayed(this, 500)
                    return
                }
                try {
                    unhook.unhook()
                    Logger.i("Recovery: two-finger hold window closed; touch hook removed")
                } catch (t: Throwable) {
                    Logger.w("Recovery: could not remove the touch hook (it stays, doing nothing)", t)
                }
            }
        }
        main.postDelayed(close, RecoveryLogic.HOLD_WINDOW_MS + 100)
    }

    private fun showRecoveryDialog(activity: Activity) {
        if (activity.isFinishing || activity.isDestroyed) return
        try {
            val choices = Choice.values()
            AlertDialog.Builder(activity, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle("Fushicho recovery")
                .setItems(choices.map { it.label }.toTypedArray()) { _, which -> choose(activity, choices[which]) }
                .setNegativeButton("Cancel") { _, _ -> Logger.i("Recovery: dialog cancelled") }
                .show()
            Logger.i("Recovery: dialog opened by a two-finger hold")
        } catch (t: Throwable) {
            Logger.w("Recovery: could not show the recovery dialog", t)
        }
    }

    private fun choose(activity: Activity, choice: Choice) {
        Logger.i("Recovery: chose ${choice.label}")
        when (choice) {
            Choice.RELOAD -> reloadOrRestart(choice.label)
            Choice.SAFE_MODE -> requestSafeMode(activity, "the recovery dialog")
            Choice.PLUGINS_OFF -> {
                if (!saveConfig("turning off all plugins") { RecoveryLogic.withAllPluginsOff(it) }) {
                    toast(activity, "Fushicho couldn't turn plugins off: its settings file can't be written right now.")
                    return
                }
                toast(activity, "Fushicho: plugins are turned off at the next normal start")
                if (requests.injected()) reloadOrRestart(choice.label) else configStore.release()
            }
        }
    }

    // ------------------------------------------------------------------ shortcut

    private fun publishShortcutLater(context: Context) {
        val component = launcherComponent ?: return
        val thread = Thread({
            try {
                publishShortcut(context, component)
            } catch (t: Throwable) {
                Logger.w("Recovery: launcher shortcut not added", t)
            }
        }, "fushicho-recovery-shortcut")
        thread.isDaemon = true
        thread.start()
    }

    private fun publishShortcut(context: Context, component: ComponentName) {
        val manager = context.getSystemService(ShortcutManager::class.java)
        if (manager == null) {
            Logger.w("Recovery: launcher shortcut not added: no ShortcutManager")
            return
        }
        val intent = Intent(RecoveryLogic.ACTION_SAFE_MODE).setComponent(component)
        val builder = ShortcutInfo.Builder(context, RecoveryLogic.SHORTCUT_ID)
            .setShortLabel(RecoveryLogic.SHORTCUT_LABEL)
            .setLongLabel("Start Discord in Fushicho safe mode")
            .setIntent(intent)
        drawIcon(context)?.let(builder::setIcon)
        val added = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                // Discord fills every slot with recent chats. A push makes room, as Discord's own do:
                // Android drops the lowest-ranked one. Rank 0: a launcher only shows the first few.
                manager.pushDynamicShortcut(builder.setRank(0).build())
                manager.dynamicShortcuts.any { it.id == RecoveryLogic.SHORTCUT_ID }
            } else {
                manager.addDynamicShortcuts(listOf(builder.build()))
            }
        } catch (e: IllegalArgumentException) {
            // Before Android 11, Discord's own shortcuts can fill the launcher's slots.
            Logger.w("Recovery: launcher shortcut not added: ${e.message} (limit ${manager.maxShortcutCountPerActivity}); use the two-finger hold")
            return
        } catch (e: IllegalStateException) {
            Logger.w("Recovery: launcher shortcut not added: ${e.message}")
            return
        }
        if (added) Logger.i("Recovery: launcher shortcut \"${RecoveryLogic.SHORTCUT_LABEL}\" published")
        else Logger.w("Recovery: launcher shortcut not added: Android is rate-limiting shortcut updates")
    }

    /** A shield on Fushicho's orange, drawn as an adaptive icon (108 dp, glyph in the safe zone). */
    private fun drawIcon(context: Context): Icon? = try {
        val size = (108 * context.resources.displayMetrics.density).roundToInt().coerceAtLeast(108)
        val bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        canvas.drawColor(Color.rgb(232, 87, 42))
        val s = size / 108f
        val shield = Path().apply {
            moveTo(54 * s, 34 * s)
            lineTo(72 * s, 40 * s)
            lineTo(72 * s, 54 * s)
            cubicTo(72 * s, 64 * s, 64 * s, 71 * s, 54 * s, 75 * s)
            cubicTo(44 * s, 71 * s, 36 * s, 64 * s, 36 * s, 54 * s)
            lineTo(36 * s, 40 * s)
            close()
        }
        canvas.drawPath(shield, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE })
        val check = Path().apply {
            moveTo(46 * s, 54 * s)
            lineTo(52 * s, 60 * s)
            lineTo(63 * s, 48 * s)
        }
        canvas.drawPath(check, Paint(Paint.ANTI_ALIAS_FLAG).apply {
            color = Color.rgb(232, 87, 42)
            style = Paint.Style.STROKE
            strokeWidth = 4.5f * s
            strokeCap = Paint.Cap.ROUND
            strokeJoin = Paint.Join.ROUND
        })
        Icon.createWithAdaptiveBitmap(bitmap)
    } catch (t: Throwable) {
        Logger.w("Recovery: could not draw the shortcut icon; using none", t)
        null
    }

    // ------------------------------------------------------------------ helpers

    /** Writes config.json with [change] applied (see [ConfigStore.change]); false (logged) when it can't. */
    private fun saveConfig(what: String, change: (Map<String, Any?>) -> Map<String, Any?>): Boolean = try {
        configStore.change(change)
        true
    } catch (t: Throwable) {
        Logger.w("Recovery: could not save config.json for $what", t)
        false
    }

    /** Reloads Discord's JavaScript; when React Native's reload isn't there, restarts Discord. */
    private fun reloadOrRestart(why: String) {
        try {
            Logger.i("Recovery: reloading ($why): ${reload()}")
        } catch (t: Throwable) {
            Logger.w("Recovery: reload failed (${t.message}); restarting Discord instead")
            try {
                restart()
            } catch (e: Throwable) {
                configStore.release()
                Logger.e("Recovery: restarting Discord failed too; close and reopen Discord", e)
            }
        }
    }

    private fun toast(activity: Activity, text: String) {
        main.post {
            try {
                Toast.makeText(activity, text, Toast.LENGTH_SHORT).show()
            } catch (_: Throwable) {
                // A toast is only a hint.
            }
        }
    }

    private inline fun step(name: String, block: () -> Unit) {
        try {
            block()
        } catch (t: Throwable) {
            Logger.e("Recovery: $name failed and was skipped", t)
        }
    }

    companion object {
        /** The most-derived declaration of [name] in [cls] and its superclasses, or null. */
        fun declaredInHierarchy(cls: Class<*>, name: String, vararg params: Class<*>): Method? {
            var c: Class<*>? = cls
            while (c != null && c != Any::class.java) {
                try {
                    return c.getDeclaredMethod(name, *params)
                } catch (_: NoSuchMethodException) {
                    c = c.superclass
                } catch (_: Throwable) {
                    c = c.superclass
                }
            }
            return null
        }
    }
}
