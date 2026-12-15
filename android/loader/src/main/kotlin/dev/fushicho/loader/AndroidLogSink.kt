package dev.fushicho.loader

import android.util.Log
import de.robv.android.xposed.XposedBridge
import dev.fushicho.loader.logic.LogSink
import dev.fushicho.loader.logic.Logger

/** Sends log lines to logcat (tag "Fushicho") and to the Xposed framework log. */
object AndroidLogSink : LogSink {
    override fun write(level: Logger.Level, message: String, error: Throwable?) {
        try {
            when (level) {
                Logger.Level.DEBUG -> Log.d(LoaderInfo.TAG, message, error)
                Logger.Level.INFO -> Log.i(LoaderInfo.TAG, message, error)
                Logger.Level.WARN -> Log.w(LoaderInfo.TAG, message, error)
                Logger.Level.ERROR -> Log.e(LoaderInfo.TAG, message, error)
            }
        } catch (_: Throwable) {
        }
        if (level == Logger.Level.DEBUG) return
        try {
            XposedBridge.log("[${LoaderInfo.TAG}] ${level.name}: $message")
            if (error != null) XposedBridge.log(error)
        } catch (_: Throwable) {
            // Not running under Xposed (should not happen) – logcat already has it.
        }
    }
}
