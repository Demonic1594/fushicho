package dev.fushicho.loader

import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.Process
import dev.fushicho.loader.logic.Logger

/** Relaunches Discord: starts its launcher activity in a fresh task, then ends this process. */
object AppRestart {
    private const val KILL_DELAY_MS = 300L

    fun restart() {
        val context = DiscordInfo.application() ?: throw IllegalStateException("no application context yet")
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
            ?: throw IllegalStateException("Discord has no launcher activity")
        val component = launch.component ?: throw IllegalStateException("launcher intent has no component")
        // makeRestartActivityTask = ACTION_MAIN + CATEGORY_LAUNCHER + NEW_TASK | CLEAR_TASK.
        val intent = Intent.makeRestartActivityTask(component)
        context.startActivity(intent) // throws (and we don't kill) if the system refuses
        Logger.i("Restarting Discord")
        // Give the bridge a moment to resolve the JS promise, then end the process; Android
        // starts a new one for the activity we just launched.
        Handler(Looper.getMainLooper()).postDelayed({ Process.killProcess(Process.myPid()) }, KILL_DELAY_MS)
    }
}
