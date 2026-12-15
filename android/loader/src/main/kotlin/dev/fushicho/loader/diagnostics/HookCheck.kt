package dev.fushicho.loader.diagnostics

import de.robv.android.xposed.XC_MethodHook
import de.robv.android.xposed.XposedBridge
import dev.fushicho.loader.logic.Logger

/**
 * Checks that method hooking works in this process at all, by hooking a method of our own and
 * calling it. On a new Android version the hooking framework (LSPatch / LSPosed) may load the
 * module but fail to hook; this tells that apart from Discord's code having changed.
 */
object HookCheck {
    @Volatile
    private var counter = 0

    /** Returns 0 unless hooked. Not trivial, so it is less likely to be inlined. */
    @JvmStatic
    fun probe(step: Int): Int {
        counter += step
        return if (counter < 0) counter else 0
    }

    /** True if hooking works, false if it doesn't, null if the check itself could not run. */
    fun run(): Boolean? = try {
        val method = HookCheck::class.java.getDeclaredMethod("probe", Int::class.javaPrimitiveType)
        val unhook = XposedBridge.hookMethod(method, object : XC_MethodHook() {
            override fun afterHookedMethod(param: MethodHookParam) {
                param.result = 1
            }
        })
        val works = probe(1) == 1
        try { unhook.unhook() } catch (_: Throwable) {}
        if (works) Logger.i("Hook check: hooking works in this process")
        else Logger.e("Hook check: hooking does NOT work in this process; Fushicho can't change Discord on this phone")
        works
    } catch (t: Throwable) {
        Logger.e("Hook check could not run", t)
        null
    }
}
