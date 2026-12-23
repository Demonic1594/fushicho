package dev.fushicho.loader

import android.content.res.AssetManager
import de.robv.android.xposed.XposedBridge
import dev.fushicho.loader.logic.InjectionTracker
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.ScriptPlan

/**
 * Hooks React Native's script loading (docs/architecture.md section 1). Before Discord's bundle
 * loads into a React instance, the scripts from [prepare] run in that instance with the
 * original `loadScriptFromFile`, once per instance. A reload (bridge `app.reload`, or Discord's
 * own BundleUpdaterManager.reload) makes a new React instance, which is injected the same way:
 * native.js is written again and the boot guard counts it as a new start.
 */
class ScriptInjector(private val prepare: () -> List<ScriptPlan.Script>) {
    companion object {
        /** Bridgeless architecture: the JNI entry points. Their names are fixed by JNI registration. */
        const val REACT_INSTANCE = "com.facebook.react.runtime.ReactInstance"

        /** Java-level script loaders, used when the JNI entry points can't be hooked. */
        val LOADER_CLASSES = listOf(
            "com.facebook.react.runtime.ReactInstance\$loadJSBundle\$1", // bridgeless, Kotlin ReactInstance
            "com.facebook.react.runtime.ReactInstance\$1", // bridgeless, Java ReactInstance
            "com.facebook.react.bridge.CatalystInstanceImpl", // legacy architecture
        )
    }

    private val tracker = InjectionTracker()

    /** Returns how many places were hooked (0 means Fushicho can't inject on this build). */
    fun install(classLoader: ClassLoader): Int {
        var hooked = 0
        // Discord's build can rename the bundle-loader delegate classes (R8), so the bridgeless
        // ReactInstance is hooked at its native load methods first. The delegate classes are then
        // skipped, so one load can't inject twice.
        val nativeHooked = hookReactInstanceNatives(classLoader)
        if (nativeHooked) hooked++
        for (name in LOADER_CLASSES) {
            if (nativeHooked && name.startsWith(REACT_INSTANCE)) continue
            val cls = Hooks.findClass(name, classLoader)
            if (cls == null) {
                Logger.i("$name not found; skipped")
                continue
            }
            val bool = Boolean::class.javaPrimitiveType!!
            val fromFile = Hooks.findMethod(cls, "loadScriptFromFile", String::class.java, String::class.java, bool)
            val fromAssets = Hooks.findMethod(cls, "loadScriptFromAssets", AssetManager::class.java, String::class.java, bool)
            if (fromFile == null) {
                Logger.i("$name has no loadScriptFromFile(String, String, boolean); skipped")
                continue
            }
            var any = false
            for (target in listOfNotNull(fromFile, fromAssets)) {
                any = Hooks.before(target, "${cls.name.substringAfterLast('.')}.${target.name}") { param ->
                    val instance = param.thisObject ?: return@before
                    if (!tracker.claim(instance)) return@before
                    ReactReload.remember(InjectionTracker.instanceKey(instance))
                    noteBundle(target.name == "loadScriptFromFile", param.args)
                    val sync = param.args.getOrNull(2) as? Boolean ?: true
                    runScripts { path -> XposedBridge.invokeOriginalMethod(fromFile, instance, arrayOf<Any?>(path, path, sync)) }
                } || any
            }
            if (any) hooked++
        }
        if (hooked == 0) Logger.e("No React Native script loader found: Fushicho can't inject into this Discord version")
        return hooked
    }

    /**
     * Hooks `ReactInstance.loadJSBundleFromFile(String, String)` and
     * `loadJSBundleFromAssets(AssetManager, String)`, the native methods every bridgeless
     * bundle load goes through. Scripts run through the original `loadJSBundleFromFile`.
     */
    private fun hookReactInstanceNatives(classLoader: ClassLoader): Boolean {
        val cls = Hooks.findClass(REACT_INSTANCE, classLoader)
        if (cls == null) {
            Logger.i("$REACT_INSTANCE not found (no bridgeless runtime)")
            return false
        }
        val fromFile = Hooks.findMethod(cls, "loadJSBundleFromFile", String::class.java, String::class.java)
        val fromAssets = Hooks.findMethod(cls, "loadJSBundleFromAssets", AssetManager::class.java, String::class.java)
        if (fromFile == null) {
            Logger.w("$REACT_INSTANCE has no loadJSBundleFromFile(String, String)")
            return false
        }
        var any = false
        for (target in listOfNotNull(fromFile, fromAssets)) {
            any = Hooks.before(target, "ReactInstance.${target.name}") { param ->
                val instance = param.thisObject ?: return@before
                if (!tracker.claim(instance)) return@before
                ReactReload.remember(instance)
                Logger.i("Discord's bundle is loading (${target.name}); running Fushicho's scripts first")
                noteBundle(target.name == "loadJSBundleFromFile", param.args)
                runScripts { path -> XposedBridge.invokeOriginalMethod(fromFile, instance, arrayOf<Any?>(path, path)) }
            } || any
        }
        return any
    }

    /** Tells [DiscordBundle] what is being loaded: a file path (first argument) or an asset URL (second). */
    private fun noteBundle(fromFile: Boolean, args: Array<Any?>) {
        DiscordBundle.loading(fromFile, args.getOrNull(if (fromFile) 0 else 1), args.getOrNull(0) as? AssetManager)
    }

    private fun runScripts(load: (String) -> Unit) {
        val scripts = try {
            prepare()
        } catch (t: Throwable) {
            Logger.e("Preparing scripts failed; Discord loads without Fushicho", t)
            return
        }
        for (script in scripts) {
            try {
                Logger.i("Running ${script.kind.name.lowercase()} script ${script.path}")
                load(script.path)
            } catch (t: Throwable) {
                Logger.e("Script ${script.path} failed", t)
            }
        }
    }
}
