package dev.fushicho.loader.logic

import java.lang.reflect.Method
import java.lang.reflect.Modifier

/**
 * Pure helpers for "block this method" hooks: which methods to hook, and what a blocked call
 * returns instead. Only methods with a value that can't break the caller are blocked.
 */
object HookTargets {
    /** What a blocked call returns. */
    sealed interface SafeReturn {
        /** Return this value (`null` for `void`, which skips the method). */
        data class Value(val value: Any?) : SafeReturn

        /** Return the object the method was called on (builder style, e.g. `AppsFlyerLib.init`). */
        data object Receiver : SafeReturn
    }

    /**
     * A safe return value for a method returning [returnType], declared in [declaringClass]:
     * nothing for `void`, `false`/zero for primitives (`true` for booleans when [booleanValue] says so),
     * the receiver when an instance method returns its own type, otherwise null (not blockable:
     * an invented object or a null could crash the caller).
     */
    fun safeReturn(returnType: Class<*>, declaringClass: Class<*>, isStatic: Boolean, booleanValue: Boolean = false): SafeReturn? = when {
        returnType == Void.TYPE || returnType == Void::class.java -> SafeReturn.Value(null)
        returnType == java.lang.Boolean.TYPE -> SafeReturn.Value(booleanValue)
        returnType == Integer.TYPE -> SafeReturn.Value(0)
        returnType == java.lang.Long.TYPE -> SafeReturn.Value(0L)
        returnType == java.lang.Short.TYPE -> SafeReturn.Value(0.toShort())
        returnType == java.lang.Byte.TYPE -> SafeReturn.Value(0.toByte())
        returnType == java.lang.Float.TYPE -> SafeReturn.Value(0f)
        returnType == java.lang.Double.TYPE -> SafeReturn.Value(0.0)
        returnType == Character.TYPE -> SafeReturn.Value('\u0000')
        !isStatic && returnType != Any::class.java && returnType.isAssignableFrom(declaringClass) -> SafeReturn.Receiver
        else -> null
    }

    data class Target(val method: Method, val safeReturn: SafeReturn)

    /** [targets] to hook, and [unsafe] methods that matched by name but have no safe return value. */
    data class Selection(val targets: List<Target>, val unsafe: List<Method>)

    /**
     * The declared methods named in [names] that can be blocked: not abstract, synthetic or bridge;
     * static only when [staticOnly]. Sorted by signature so logs and tests are stable.
     */
    fun select(methods: Array<Method>, names: Set<String>, staticOnly: Boolean = false): Selection {
        val targets = ArrayList<Target>()
        val unsafe = ArrayList<Method>()
        for (m in methods.sortedBy { signature(it) }) {
            if (m.name !in names || m.isSynthetic || m.isBridge) continue
            val mods = m.modifiers
            if (Modifier.isAbstract(mods)) continue
            val isStatic = Modifier.isStatic(mods)
            if (staticOnly && !isStatic) continue
            val ret = safeReturn(m.returnType, m.declaringClass, isStatic)
            if (ret == null) unsafe += m else targets += Target(m, ret)
        }
        return Selection(targets, unsafe)
    }

    /** `public static void a(android.content.Context, java.lang.String)`. */
    fun signature(m: Method): String {
        val mods = Modifier.toString(m.modifiers)
        val params = m.parameterTypes.joinToString(", ") { it.typeName }
        return (if (mods.isEmpty()) "" else "$mods ") + "${m.returnType.typeName} ${m.name}($params)"
    }

    /** Every declared method of a class as a sorted signature list (for the log). */
    fun signatures(methods: Array<Method>): List<String> = methods.map { signature(it) }.sorted()
}

/**
 * Skips native tweaks for a start that follows failed ones, so a tweak that breaks Discord's
 * start can still be switched off from Discord (docs/architecture.md section 7).
 *
 * [pendingCount] counts starts that applied native tweaks and then stopped before Discord's bundle
 * loaded, within [CONFIRM_AFTER_MS] (`home/native-pending`, see `io.NativeStartGuard`);
 * [bootCount] is the crash-loop counter (`home/boot-count`).
 */
object NativeTweakGuard {
    const val PENDING_LIMIT = 2

    /**
     * A start whose process is still running this long after the native tweaks were applied
     * survived them, even if it never loads Discord's bundle (a background start).
     */
    const val CONFIRM_AFTER_MS = 20_000L

    fun skipReason(pendingCount: Int, bootCount: Int): String? = when {
        pendingCount >= PENDING_LIMIT ->
            "skipped for this start: Discord stopped $pendingCount times in a row before loading"
        bootCount >= SafeModePolicy.THRESHOLD - 1 ->
            "skipped for this start: Discord did not finish starting ${SafeModePolicy.THRESHOLD - 1} times in a row"
        else -> null
    }
}
