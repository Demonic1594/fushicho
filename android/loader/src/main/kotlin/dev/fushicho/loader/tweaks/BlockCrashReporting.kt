package dev.fushicho.loader.tweaks

import dev.fushicho.loader.Hooks
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.Tweak

/**
 * Turns off Discord's Sentry crash reporting.
 *
 * - `com.discord.crash_reporting.CrashReporting.isDisabled()` (newer Discord builds) is forced to
 *   return true, so Discord's own wrapper skips Sentry. Its `init` is deliberately NOT blocked:
 *   Discord asserts that it ran, and blocking it is reported to crash newer builds.
 * - `io.sentry.android.core.SentryInitProvider.onCreate()` (Sentry's auto-init content provider)
 *   returns true without initializing, in case the provider is enabled.
 *
 * Every lookup is optional: missing classes or methods are logged and skipped.
 */
object BlockCrashReporting : Tweak {
    override val id = "blockCrashReporting"
    override val default = true

    private const val CRASH_REPORTING = "com.discord.crash_reporting.CrashReporting"
    private const val SENTRY_INIT_PROVIDER = "io.sentry.android.core.SentryInitProvider"

    override fun apply(classLoader: ClassLoader) {
        var applied = 0

        val crashReporting = Hooks.findClass(CRASH_REPORTING, classLoader)
        val isDisabled = crashReporting?.declaredMethods?.firstOrNull {
            it.name == "isDisabled" && it.parameterTypes.isEmpty() && it.returnType == Boolean::class.javaPrimitiveType
        }
        if (isDisabled != null) {
            if (Hooks.before(isDisabled, "CrashReporting.isDisabled") { it.result = true }) applied++
        } else {
            Logger.i("CrashReporting.isDisabled() not found (class ${if (crashReporting == null) "missing" else "present"}); skipped")
        }

        val provider = Hooks.findClass(SENTRY_INIT_PROVIDER, classLoader)
        val onCreate = provider?.let { Hooks.findMethod(it, "onCreate") }
        if (onCreate != null && onCreate.returnType == Boolean::class.javaPrimitiveType) {
            if (Hooks.before(onCreate, "SentryInitProvider.onCreate") { it.result = true }) applied++
        } else {
            Logger.i("SentryInitProvider.onCreate() not found; skipped")
        }

        Logger.i("blockCrashReporting: $applied hook(s) installed")
    }
}
