package dev.fushicho.loader.logic

import java.lang.reflect.Method
import java.lang.reflect.Modifier

/**
 * A method as a signature-based selection sees it: its name (which R8 may have changed), its
 * return and parameter type names (`void`, `java.lang.String`, `java.lang.String[]`) and modifiers.
 */
data class MethodShape(
    val name: String,
    val returnType: String,
    val params: List<String>,
    val isStatic: Boolean,
    val isPublic: Boolean = true,
    val isAbstract: Boolean = false,
    /** Synthetic or bridge: never a target. */
    val isSynthetic: Boolean = false,
) {
    /** `c(Throwable, boolean)`: simple type names, for labels and log lines. */
    val shortSignature: String
        get() = "$name(" + params.joinToString(", ") { it.substringAfterLast('.') } + ")"

    companion object {
        fun of(m: Method): MethodShape {
            val mods = m.modifiers
            return MethodShape(
                name = m.name,
                returnType = m.returnType.typeName,
                params = m.parameterTypes.map { it.typeName },
                isStatic = Modifier.isStatic(mods),
                isPublic = Modifier.isPublic(mods),
                isAbstract = Modifier.isAbstract(mods),
                isSynthetic = m.isSynthetic || m.isBridge,
            )
        }
    }
}

/**
 * Which methods of Discord's `com.discord.crash_reporting.CrashReporting` to block once R8 renamed
 * them (Discord ~352 and later), picked by signature shape rather than by name. Only `void` methods
 * that send a report or a breadcrumb are blocked (they return without running):
 *
 * - any `void` method with a `java.lang.Throwable` parameter (exception reports);
 * - the instance `void (String, Map, String, <com.discord.crash_reporting type>, boolean)` (an event report);
 * - the static `void (CrashReporting, String, Map, String, int)` (its default-arguments wrapper);
 * - `addBreadcrumbBatchBinary(ByteBuffer)` and `libdiscoreAddBreadcrumb(String, String, String)`,
 *   which kept their names (they're called from native code).
 *
 * Never blocked: anything taking an `android.content.Context` or an `io.sentry.*` type (Sentry's start;
 * Discord asserts that it ran), `libdiscoreEmitRustPanic` (returns a String on the Rust panic path),
 * and any method returning a value.
 */
object CrashReportingTargets {
    const val CLASS = "com.discord.crash_reporting.CrashReporting"
    private const val PACKAGE = "com.discord.crash_reporting."
    private const val STRING = "java.lang.String"
    private const val MAP = "java.util.Map"

    enum class Kind {
        /** Has a Throwable parameter: an exception report. */
        THROWABLE,

        /** An event report (instance method, or its static default-arguments wrapper). */
        EVENT,

        /** A breadcrumb, by its kept name. */
        BREADCRUMB,
    }

    data class Pick(val index: Int, val shape: MethodShape, val kind: Kind) {
        /** `CrashReporting.c(Throwable, boolean)`. */
        val label: String get() = "CrashReporting." + shape.shortSignature
    }

    data class Skip(val index: Int, val shape: MethodShape, val reason: String) {
        val label: String get() = "CrashReporting." + shape.shortSignature
    }

    /** [picks] to block, in signature order; [skipped] methods worth a log line saying why not. */
    data class Selection(val picks: List<Pick>, val skipped: List<Skip>)

    fun select(shapes: List<MethodShape>): Selection {
        val picks = ArrayList<Pick>()
        val skipped = ArrayList<Skip>()
        val order = shapes.indices.sortedBy { shapes[it].let { s -> s.shortSignature + " " + s.returnType + " " + s.isStatic } }
        for (i in order) {
            val s = shapes[i]
            if (s.isAbstract || s.isSynthetic) continue
            if (s.params.any { it == "android.content.Context" || it.startsWith("io.sentry.") }) {
                skipped += Skip(i, s, "starts Sentry")
                continue
            }
            if (s.name == "libdiscoreEmitRustPanic") {
                skipped += Skip(i, s, "Rust panic path, returns ${s.returnType.substringAfterLast('.')}")
                continue
            }
            val kind = kindOf(s) ?: continue
            if (s.returnType != "void") {
                skipped += Skip(i, s, "returns ${s.returnType.substringAfterLast('.')}")
                continue
            }
            picks += Pick(i, s, kind)
        }
        return Selection(picks, skipped)
    }

    /** The kind a method's shape matches, ignoring its return type; null for none. */
    private fun kindOf(s: MethodShape): Kind? {
        val p = s.params
        return when {
            p.any { it == "java.lang.Throwable" } -> Kind.THROWABLE
            !s.isStatic && s.isPublic && p.size == 5 && p[0] == STRING && p[1] == MAP && p[2] == STRING &&
                p[3].startsWith(PACKAGE) && p[4] == "boolean" -> Kind.EVENT
            s.isStatic && p == listOf(CLASS, STRING, MAP, STRING, "int") -> Kind.EVENT
            s.name == "addBreadcrumbBatchBinary" && p == listOf("java.nio.ByteBuffer") -> Kind.BREADCRUMB
            s.name == "libdiscoreAddBreadcrumb" && p == listOf(STRING, STRING, STRING) -> Kind.BREADCRUMB
            else -> null
        }
    }

    /** What to report for Discord's CrashReporting wrapper. */
    data class Status(val found: List<String>, val missing: List<String>, val note: String?)

    /**
     * Found: `CrashReporting.isDisabled` (older Discord) and every hooked pick by signature.
     * Missing (so the tweak is "partial") only when neither isDisabled nor a Throwable report
     * sender was hooked; event and breadcrumb hooks alone don't stop exception reports.
     */
    fun status(classPresent: Boolean, isDisabledHooked: Boolean, hooked: List<Pick>): Status {
        if (!classPresent) return Status(emptyList(), emptyList(), "no CrashReporting class in this Discord")
        val found = ArrayList<String>()
        if (isDisabledHooked) found += "CrashReporting.isDisabled"
        hooked.forEach { found += it.label }
        if (isDisabledHooked) return Status(found, emptyList(), null)
        return if (hooked.any { it.kind == Kind.THROWABLE }) {
            Status(found, emptyList(), "Discord renamed CrashReporting's methods; its report senders were picked by signature")
        } else {
            Status(
                found, listOf("CrashReporting report senders"),
                "Discord renamed CrashReporting's methods and none matched a known report sender; Sentry's own start is blocked instead",
            )
        }
    }
}
