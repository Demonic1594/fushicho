package dev.fushicho.loader

import de.robv.android.xposed.IXposedHookLoadPackage
import de.robv.android.xposed.IXposedHookZygoteInit
import de.robv.android.xposed.callbacks.XC_LoadPackage
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.Repackaged
import java.util.concurrent.atomic.AtomicBoolean

/** Xposed entry point (listed in assets/xposed_init). */
class Entry : IXposedHookZygoteInit, IXposedHookLoadPackage {
    companion object {
        @Volatile
        private var modulePath: String? = null
        private val started = AtomicBoolean(false)
    }

    override fun initZygote(startupParam: IXposedHookZygoteInit.StartupParam) {
        modulePath = startupParam.modulePath
    }

    override fun handleLoadPackage(lpparam: XC_LoadPackage.LoadPackageParam) {
        try {
            val pkg = lpparam.packageName ?: return
            // Discord's own packages, or a copy of Discord the manager installed under another
            // name (see Repackaged.shouldInject: only when the loader was embedded into this app).
            val appDataDir = lpparam.appInfo?.dataDir
            if (!Repackaged.shouldInject(pkg, LoaderInfo.TARGET_PACKAGES, appDataDir, modulePath)) return
            // Only Discord's main process (not its other processes, nor apps that load Discord's code).
            val process = lpparam.processName
            if (process != null && process != pkg) return
            if (!started.compareAndSet(false, true)) return

            Logger.sink = AndroidLogSink
            val dataDir = appDataDir ?: run {
                Logger.e("No data folder for $pkg; Fushicho stays off")
                return
            }
            Fushicho(pkg, dataDir, modulePath, lpparam.appInfo?.icon ?: 0).start(lpparam.classLoader)
        } catch (t: Throwable) {
            // Never let the loader take Discord down.
            try {
                Logger.e("Fushicho failed to start", t)
            } catch (_: Throwable) {
            }
        }
    }
}
