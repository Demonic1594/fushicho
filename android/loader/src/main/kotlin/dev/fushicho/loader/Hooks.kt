package dev.fushicho.loader

import de.robv.android.xposed.XC_MethodHook
import de.robv.android.xposed.XposedBridge
import de.robv.android.xposed.XposedHelpers
import dev.fushicho.loader.logic.Logger
import java.lang.reflect.Member
import java.lang.reflect.Method

/** Small helpers so every hook is wrapped: a failing callback is logged and Discord carries on. */
object Hooks {
    fun findClass(name: String, classLoader: ClassLoader): Class<*>? = try {
        XposedHelpers.findClassIfExists(name, classLoader)
    } catch (t: Throwable) {
        Logger.w("Lookup of $name failed", t)
        null
    }

    /** The declared method with exactly these parameter types, or null. */
    fun findMethod(cls: Class<*>, name: String, vararg params: Class<*>): Method? = try {
        cls.getDeclaredMethod(name, *params)
    } catch (_: NoSuchMethodException) {
        null
    } catch (t: Throwable) {
        Logger.w("Lookup of ${cls.name}.$name failed", t)
        null
    }

    /**
     * Hooks [member] with a before-callback. Exceptions thrown by [before] are caught and
     * logged; the original method then runs as if there were no hook.
     */
    fun before(member: Member, label: String, before: (XC_MethodHook.MethodHookParam) -> Unit): Boolean = try {
        XposedBridge.hookMethod(member, object : XC_MethodHook() {
            override fun beforeHookedMethod(param: MethodHookParam) {
                try {
                    before(param)
                } catch (t: Throwable) {
                    Logger.e("Hook $label failed; Discord continues normally", t)
                }
            }
        })
        Logger.i("Hooked $label")
        true
    } catch (t: Throwable) {
        Logger.e("Could not hook $label", t)
        false
    }
}
