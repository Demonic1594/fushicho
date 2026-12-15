package dev.fushicho.loader

import de.robv.android.xposed.XC_MethodHook
import de.robv.android.xposed.XposedBridge
import de.robv.android.xposed.XposedHelpers
import dev.fushicho.loader.logic.HookTargets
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

    /** [cls]'s declared methods, or none when they can't be listed (a missing parameter type). */
    fun declaredMethods(cls: Class<*>): Array<Method> = try {
        cls.declaredMethods
    } catch (t: Throwable) {
        Logger.w("Could not list the methods of ${cls.name}", t)
        emptyArray()
    }

    /** [cls]'s declared fields, or none when they can't be listed. */
    fun declaredFields(cls: Class<*>): Array<java.lang.reflect.Field> = try {
        cls.declaredFields
    } catch (t: Throwable) {
        Logger.w("Could not list the fields of ${cls.name}", t)
        emptyArray()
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

    /** Like [before], with an after-callback (the original method has already run). */
    fun after(member: Member, label: String, after: (XC_MethodHook.MethodHookParam) -> Unit): Boolean = try {
        XposedBridge.hookMethod(member, object : XC_MethodHook() {
            override fun afterHookedMethod(param: MethodHookParam) {
                try {
                    after(param)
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

    /**
     * Makes [target] return its safe value without running. A builder-style call whose receiver
     * is somehow missing runs normally.
     */
    fun block(target: HookTargets.Target, label: String): Boolean = before(target.method, label) { param ->
        when (val ret = target.safeReturn) {
            is HookTargets.SafeReturn.Value -> param.result = ret.value
            HookTargets.SafeReturn.Receiver -> param.thisObject?.let { param.result = it }
        }
    }
}
