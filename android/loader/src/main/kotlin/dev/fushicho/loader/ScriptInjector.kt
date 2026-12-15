package dev.fushicho.loader

import android.content.res.AssetManager
import de.robv.android.xposed.XposedBridge
import dev.fushicho.loader.logic.InjectionTracker
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.ScriptPlan
import java.lang.reflect.Method

/**
 * Hooks React Native's script loading (docs/architecture.md section 1). Before Discord's bundle
 * loads into a React instance, the scripts from [prepare] run in that instance with the
 * original `loadScriptFromFile`, once per instance.
 */
class ScriptInjector(private val prepare: () -> List<ScriptPlan.Script>) {
    companion object {
        val LOADER_CLASSES = listOf(
            "com.facebook.react.runtime.ReactInstance\$loadJSBundle\$1", // bridgeless, Kotlin ReactInstance
            "com.facebook.react.runtime.ReactInstance\$1", // bridgeless, Java ReactInstance
            "com.facebook.react.bridge.CatalystInstanceImpl", // legacy architecture
        )
    }

    private val tracker = InjectionTracker()

    /** Returns how many loader classes were hooked (0 means Fushicho can't inject on this build). */
    fun install(classLoader: ClassLoader): Int {
        var hooked = 0
        for (name in LOADER_CLASSES) {
            val cls = Hooks.findClass(name, classLoader) ?: continue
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
                    val sync = param.args.getOrNull(2) as? Boolean ?: true
                    runScripts(fromFile, instance, sync)
                } || any
            }
            if (any) hooked++
        }
        if (hooked == 0) Logger.e("No React Native script loader found: Fushicho can't inject into this Discord version")
        return hooked
    }

    private fun runScripts(loadScriptFromFile: Method, instance: Any, sync: Boolean) {
        val scripts = try {
            prepare()
        } catch (t: Throwable) {
            Logger.e("Preparing scripts failed; Discord loads without Fushicho", t)
            return
        }
        for (script in scripts) {
            try {
                Logger.i("Running ${script.kind.name.lowercase()} script ${script.path}")
                XposedBridge.invokeOriginalMethod(loadScriptFromFile, instance, arrayOf<Any?>(script.path, script.path, sync))
            } catch (t: Throwable) {
                Logger.e("Script ${script.path} failed", t)
            }
        }
    }
}
