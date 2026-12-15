package dev.fushicho.loader

import android.app.ActivityManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Process
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.RestartPlan
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * "Restart Discord": ends this process and has Android start Discord again (see [RestartPlan] for
 * why the order matters). Every step is logged with the prefix "Restart:".
 */
object AppRestart {
    /** Returns [RestartPlan.REOPENING] or [RestartPlan.CLOSING]; throws when Discord is left running. */
    fun restart(ifCannotReopen: RestartPlan.IfCannotReopen): String {
        val context = DiscordInfo.application() ?: throw IllegalStateException("no application context yet")
        val component = try {
            context.packageManager.getLaunchIntentForPackage(context.packageName)?.component
        } catch (t: Throwable) {
            Logger.w("Restart: could not read Discord's launcher activity", t)
            null
        }
        val importance = importance()
        Logger.i(
            "Restart: requested (if Discord can't reopen: ${ifCannotReopen.name.lowercase()}); importance ${importance ?: "unknown"}, " +
                "launcher ${component?.flattenToShortString() ?: "none"}, Android API ${Build.VERSION.SDK_INT}",
        )
        var action = RestartPlan.decide(importance, component != null, ifCannotReopen)
        if (action == RestartPlan.Action.Relaunch && component != null) {
            val failure = relaunch(context, component)
            if (failure != null) action = RestartPlan.afterFailure(failure, ifCannotReopen)
        }
        when (val a = action) {
            is RestartPlan.Action.CloseOnly -> {
                Logger.w("Restart: ${a.reason}; closing Discord in ${RestartPlan.CLOSE_DELAY_MS} ms without reopening it")
                Handler(Looper.getMainLooper()).postDelayed({
                    Logger.i("Restart: closing Discord now")
                    Process.killProcess(Process.myPid())
                }, RestartPlan.CLOSE_DELAY_MS)
            }
            is RestartPlan.Action.Refuse -> Logger.w("Restart: not restarting: ${a.reason}")
            RestartPlan.Action.Relaunch -> Unit
        }
        return RestartPlan.answer(action)
    }

    private fun importance(): Int? = try {
        val info = ActivityManager.RunningAppProcessInfo()
        ActivityManager.getMyMemoryState(info)
        info.importance
    } catch (t: Throwable) {
        Logger.w("Restart: could not read whether Discord is in the foreground", t)
        null
    }

    /**
     * Starts Discord's launcher activity in a new task and ends the process in the same main-thread
     * step. Returns null once that is under way, or why it could not be started.
     */
    private fun relaunch(context: Context, component: ComponentName): String? {
        val intent = Intent(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_LAUNCHER)
            .setComponent(component)
            .addFlags(RestartPlan.RELAUNCH_FLAGS)
        val failure = AtomicReference<String?>(null)
        val latch = CountDownLatch(1)
        val run = Runnable {
            try {
                context.startActivity(intent)
            } catch (t: Throwable) {
                Logger.e("Restart: Android refused to start Discord's activity", t)
                failure.set("Android refused to start Discord's activity (${t.javaClass.simpleName})")
                latch.countDown()
                return@Runnable
            }
            Logger.i("Restart: Discord's activity requested in a new task; ending this process so Android starts it in a new one")
            Process.killProcess(Process.myPid())
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            run.run()
            return failure.get()
        }
        if (!Handler(Looper.getMainLooper()).postAtFrontOfQueue(run)) return "Discord's main thread is not running"
        Logger.i("Restart: handed to the main thread")
        if (!latch.await(RestartPlan.MAIN_THREAD_WAIT_MS, TimeUnit.MILLISECONDS)) {
            Logger.w("Restart: the main thread is busy; the restart happens as soon as it is free")
        }
        return failure.get()
    }
}
