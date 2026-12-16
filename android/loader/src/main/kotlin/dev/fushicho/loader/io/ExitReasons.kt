package dev.fushicho.loader.io

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import android.os.Process
import android.os.UserHandle
import dev.fushicho.loader.DiscordInfo
import dev.fushicho.loader.logic.BridgeProtocol
import dev.fushicho.loader.logic.SafeModePolicy

/**
 * Android's record of how this app's processes ended (`ApplicationExitInfo`, Android 11+), for
 * [BootGuard]. Only this app's own processes are asked about (no package name, so Android uses
 * the caller's uid; no permission needed).
 *
 * The question is asked when the loader starts, before Discord's Application exists, so the
 * system context is used for this app's user. If that fails, it waits for the Application
 * ([SafeModePolicy.ExitAnswer.NotYet]) and is asked again when Discord's bundle loads.
 */
object ExitReasons : SafeModePolicy.ExitSource {
    override fun myPid(): Int? = try {
        Process.myPid()
    } catch (_: Throwable) {
        null
    }

    override fun now(): Long = System.currentTimeMillis()

    override fun lastExit(pid: Int): SafeModePolicy.ExitAnswer {
        val sdk = Build.VERSION.SDK_INT
        if (sdk < Build.VERSION_CODES.R) return SafeModePolicy.ExitAnswer.Unsupported("Android before 11 (API $sdk) keeps no exit reasons")
        val context = DiscordInfo.application() ?: systemContext() ?: return SafeModePolicy.ExitAnswer.NotYet
        return try {
            val am = context.getSystemService(ActivityManager::class.java)
                ?: return SafeModePolicy.ExitAnswer.Unsupported("no ActivityManager")
            val info = am.getHistoricalProcessExitReasons(null, pid, 1).firstOrNull()
            SafeModePolicy.ExitAnswer.Found(info?.let { SafeModePolicy.ExitInfo(it.reason, it.status, it.timestamp) })
        } catch (t: Throwable) {
            SafeModePolicy.ExitAnswer.Unsupported(BridgeProtocol.describe(t))
        }
    }

    /** The system context, for this app's user (Android checks the user of the request). */
    private fun systemContext(): Context? = try {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
            null
        } else {
            val activityThread = Class.forName("android.app.ActivityThread")
            val current = activityThread.getMethod("currentActivityThread").invoke(null)
            val system = current?.let { activityThread.getMethod("getSystemContext").invoke(it) as? Context }
            // createContextAsUser is a system API, missing from the public SDK, so it is called by name.
            system?.let {
                Context::class.java
                    .getMethod("createContextAsUser", UserHandle::class.java, Int::class.javaPrimitiveType)
                    .invoke(it, UserHandle.getUserHandleForUid(Process.myUid()), 0) as? Context
            }
        }
    } catch (_: Throwable) {
        null
    }
}
