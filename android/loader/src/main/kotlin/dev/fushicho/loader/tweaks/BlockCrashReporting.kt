package dev.fushicho.loader.tweaks

import dev.fushicho.loader.Hooks
import dev.fushicho.loader.logic.CrashReportingTargets
import dev.fushicho.loader.logic.HookTargets
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.MethodShape
import dev.fushicho.loader.logic.Tweak
import dev.fushicho.loader.logic.TweakReport
import dev.fushicho.loader.logic.TweakResult
import java.lang.reflect.Method
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Turns off Discord's Sentry crash reporting.
 *
 * - `com.discord.crash_reporting.CrashReporting.isDisabled()` (Discord builds before ~352) is
 *   forced to return true, so Discord's own wrapper skips Sentry. Its `init` is deliberately NOT
 *   blocked: Discord asserts that it ran, and blocking it crashed builds 307 to 330. Since ~352
 *   Discord's own methods are renamed (R8): there its report and breadcrumb senders are picked by
 *   signature shape ([CrashReportingTargets]) and return without running; the init-shaped method
 *   and the Rust panic path are left alone. The class's method signatures are logged once.
 * - Sentry's own Android SDK keeps its public names: `SentryAndroid.init(...)` and
 *   `io.sentry.Sentry.init(...)` (every static overload) return without starting Sentry, and the
 *   auto-init provider `SentryInitProvider.onCreate()` returns true without initializing. With
 *   Sentry never started, its static API is a no-op.
 *
 * Every lookup is optional; a library class that isn't in this Discord is noted, not missing.
 * React Native's Sentry module is only probed and left alone: the JS tweak sentryOff skips
 * Discord's `initSentry`, which is what would call its `initNativeSdk`.
 */
object BlockCrashReporting : Tweak {
    override val id = "blockCrashReporting"
    override val default = true

    private const val SENTRY_INIT_PROVIDER = "io.sentry.android.core.SentryInitProvider"
    private const val SENTRY_ANDROID = "io.sentry.android.core.SentryAndroid"
    private const val SENTRY = "io.sentry.Sentry"
    private val RN_SENTRY = listOf("io.sentry.react.RNSentryModule", "io.sentry.react.RNSentryModuleImpl")

    private val signaturesLogged = AtomicBoolean(false)

    override fun apply(classLoader: ClassLoader): TweakResult {
        val found = ArrayList<String>()
        val missing = ArrayList<String>()
        val notes = ArrayList<String>()

        // 1. Discord's own wrapper: isDisabled by name (older Discord), else senders by signature.
        val crashReporting = Hooks.findClass(CrashReportingTargets.CLASS, classLoader)
        val methods = crashReporting?.let { Hooks.declaredMethods(it) } ?: emptyArray()
        val isDisabled = methods.firstOrNull {
            it.name == "isDisabled" && it.parameterTypes.isEmpty() && it.returnType == Boolean::class.javaPrimitiveType
        }
        val isDisabledHooked = isDisabled != null && Hooks.before(isDisabled, "CrashReporting.isDisabled") { it.result = true }
        val hooked = ArrayList<CrashReportingTargets.Pick>()
        if (crashReporting != null && !isDisabledHooked) {
            logSignaturesOnce(methods)
            val selection = CrashReportingTargets.select(methods.map { MethodShape.of(it) })
            selection.skipped.forEach { Logger.i("blockCrashReporting: not blocking ${it.label} (${it.reason})") }
            for (pick in selection.picks) {
                val target = HookTargets.Target(methods[pick.index], HookTargets.SafeReturn.Value(null))
                if (Hooks.block(target, pick.label)) hooked += pick
            }
        }
        val status = CrashReportingTargets.status(crashReporting != null, isDisabledHooked, hooked)
        found += status.found
        missing += status.missing
        status.note?.let { notes += it }

        // 2. Sentry's auto-init content provider.
        val provider = Hooks.findClass(SENTRY_INIT_PROVIDER, classLoader)
        if (provider != null) {
            val onCreate = Hooks.findMethod(provider, "onCreate")
            if (onCreate != null && onCreate.returnType == Boolean::class.javaPrimitiveType &&
                Hooks.before(onCreate, "SentryInitProvider.onCreate") { it.result = true }
            ) {
                found += "SentryInitProvider.onCreate"
            } else {
                missing += "SentryInitProvider.onCreate"
            }
        }

        // 3. Sentry's public start calls.
        for ((className, label) in listOf(SENTRY_ANDROID to "SentryAndroid", SENTRY to "Sentry")) {
            val cls = Hooks.findClass(className, classLoader)
            if (cls == null) {
                notes += "$label not found by name"
                continue
            }
            val hooked = blockStatic(cls, label, setOf("init"))
            if (hooked.isEmpty()) missing += "$label.init" else found += TweakReport.labels(label, hooked)
        }

        // 4. Probe only: React Native's Sentry module is left alone (sentryOff skips initSentry in the JS).
        val rn = RN_SENTRY.filter { Hooks.findClass(it, classLoader) != null }
        Logger.i(
            "blockCrashReporting: React Native Sentry module " +
                if (rn.isEmpty()) "not found" else "present (${rn.joinToString { it.substringAfterLast('.') }}); left alone, sentryOff skips Discord's initSentry",
        )

        return TweakResult(found, missing, notes.joinToString("; ").ifEmpty { null })
    }

    /** Hooks every blockable static method of [cls] named in [names]; returns the hooked names. */
    private fun blockStatic(cls: Class<*>, label: String, names: Set<String>): List<String> {
        val selection = HookTargets.select(Hooks.declaredMethods(cls), names, staticOnly = true)
        selection.unsafe.forEach { Logger.i("$label: not blocking ${HookTargets.signature(it)} (no safe return value)") }
        return selection.targets
            .filter { Hooks.block(it, "$label.${it.method.name}(${it.method.parameterTypes.joinToString { p -> p.simpleName }})") }
            .map { it.method.name }
    }

    /** Logs CrashReporting's declared methods (names are gone, types survive) once per process. */
    private fun logSignaturesOnce(methods: Array<Method>) {
        if (!signaturesLogged.compareAndSet(false, true)) return
        try {
            val sigs = HookTargets.signatures(methods)
            Logger.i("CrashReporting methods (${sigs.size}): " + sigs.joinToString(" | "))
        } catch (t: Throwable) {
            Logger.w("Could not list CrashReporting's methods", t)
        }
    }
}
