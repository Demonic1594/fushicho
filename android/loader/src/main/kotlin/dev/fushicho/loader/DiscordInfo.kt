package dev.fushicho.loader

import android.app.Application
import android.content.Context
import android.content.pm.PackageManager
import dev.fushicho.loader.logic.Logger

/** Discord's version, read from PackageManager once a Context exists. */
object DiscordInfo {
    @Volatile
    private var cached: Pair<String?, Long>? = null

    /**
     * The running Application. React Native starts after Application.onCreate, so this is
     * available whenever the loader needs it; it is null only very early in process start.
     */
    fun application(): Context? = try {
        val activityThread = Class.forName("android.app.ActivityThread")
        activityThread.getMethod("currentApplication").invoke(null) as? Application
    } catch (t: Throwable) {
        Logger.w("Could not get the application context", t)
        null
    }

    /** (versionName, versionCode), or null when no Context is available yet. Cached after the first success. */
    fun versions(packageName: String): Pair<String?, Long>? {
        cached?.let { return it }
        val context = application() ?: return null
        return try {
            val info = context.packageManager.getPackageInfo(packageName, 0)
            val result = info.versionName to info.longVersionCode
            cached = result
            result
        } catch (e: PackageManager.NameNotFoundException) {
            Logger.w("Package $packageName not found", e)
            null
        } catch (t: Throwable) {
            Logger.w("Could not read Discord's version", t)
            null
        }
    }
}
