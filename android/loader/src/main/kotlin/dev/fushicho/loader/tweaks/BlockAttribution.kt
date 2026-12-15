package dev.fushicho.loader.tweaks

import dev.fushicho.loader.Hooks
import dev.fushicho.loader.logic.HookTargets
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.Tweak
import dev.fushicho.loader.logic.TweakReport
import dev.fushicho.loader.logic.TweakResult
import java.lang.reflect.Modifier
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Stops install-attribution SDKs from starting or sending: AppsFlyer and Adjust, when Discord
 * ships them. Both keep their public names (their own keep rules); the calls return a safe value
 * without running (nothing for `void`, the receiver for builder-style calls such as `init`).
 *
 * - AppsFlyer: `AppsFlyerLib` is abstract and its implementation class is obfuscated, so
 *   `AppsFlyerLib.getInstance()` is hooked and, the first time it returns an object, that
 *   object's class (up to `AppsFlyerLib`) has its `start`, `init`, `logEvent`, ... blocked.
 *   Deep links don't go through these calls and keep working.
 * - Adjust: the static `Adjust.onCreate`/`initSdk`/`trackEvent`/... are blocked.
 */
object BlockAttribution : Tweak {
    override val id = "blockAttribution"
    override val default = true

    private const val APPSFLYER = "com.appsflyer.AppsFlyerLib"
    private const val ADJUST = "com.adjust.sdk.Adjust"

    private val APPSFLYER_BLOCKED = setOf(
        "start", "init", "logEvent", "logSession", "logLocation", "logAdRevenue",
        "sendPushNotificationData", "updateServerUninstallToken", "sendAdRevenue",
    )
    private val ADJUST_BLOCKED = setOf(
        "onCreate", "initSdk", "trackEvent", "trackAdRevenue", "onResume", "onPause",
        "trackPlayStoreSubscription", "trackThirdPartySharing", "trackMeasurementConsent", "sendFirstPackages",
    )

    private val handledClasses = HashSet<Class<*>>()
    private val appsFlyerHooked = CopyOnWriteArrayList<String>()

    @Volatile
    private var appsFlyerInstanceSeen = false

    override fun apply(classLoader: ClassLoader): TweakResult {
        val found = ArrayList<String>()
        val missing = ArrayList<String>()
        val notes = ArrayList<String>()

        val appsFlyer = Hooks.findClass(APPSFLYER, classLoader)
        if (appsFlyer != null) {
            val getInstance = Hooks.declaredMethods(appsFlyer).firstOrNull {
                it.name == "getInstance" && it.parameterTypes.isEmpty() && Modifier.isStatic(it.modifiers)
            }
            val hooked = getInstance != null && Hooks.after(getInstance, "AppsFlyerLib.getInstance") { param ->
                param.result?.let { onAppsFlyerInstance(it.javaClass, appsFlyer) }
            }
            if (hooked) found += "AppsFlyerLib.getInstance" else missing += "AppsFlyerLib.getInstance"
            // Older SDKs implement the calls in AppsFlyerLib itself; abstract methods are skipped.
            hookAppsFlyerClasses(appsFlyer, appsFlyer)
        } else {
            notes += "AppsFlyer not in this Discord"
        }

        val adjust = Hooks.findClass(ADJUST, classLoader)
        if (adjust != null) {
            val selection = HookTargets.select(Hooks.declaredMethods(adjust), ADJUST_BLOCKED, staticOnly = true)
            logUnsafe("Adjust", selection)
            val names = selection.targets.filter { Hooks.block(it, "Adjust.${it.method.name}") }.map { it.method.name }
            if (names.isEmpty()) missing += "Adjust.onCreate" else found += TweakReport.labels("Adjust", names)
        } else {
            notes += "Adjust not in this Discord"
        }

        return TweakResult(found, missing, notes.joinToString("; ").ifEmpty { null })
    }

    /** Adds the AppsFlyer calls hooked since start (they are hooked when Discord first uses AppsFlyer). */
    override fun current(applied: TweakResult): TweakResult {
        if ("AppsFlyerLib.getInstance" !in applied.found) return applied
        val names = appsFlyerHooked.toList()
        val found = applied.found + TweakReport.labels("AppsFlyerLib", names)
        val missing = if (appsFlyerInstanceSeen && names.isEmpty()) applied.missing + "AppsFlyerLib.start" else applied.missing
        val waiting = if (!appsFlyerInstanceSeen && names.isEmpty()) "AppsFlyer not used yet; its calls are blocked when Discord first gets it" else null
        val note = listOfNotNull(applied.note, waiting).joinToString("; ").ifEmpty { null }
        return TweakResult(found, missing, note)
    }

    private fun onAppsFlyerInstance(cls: Class<*>, base: Class<*>) {
        if (!appsFlyerInstanceSeen) {
            appsFlyerInstanceSeen = true
            Logger.i("blockAttribution: AppsFlyer instance is ${cls.name}")
        }
        hookAppsFlyerClasses(cls, base)
    }

    /** Blocks the calls declared in [cls] and its superclasses up to [base], each class once. */
    @Synchronized
    private fun hookAppsFlyerClasses(cls: Class<*>, base: Class<*>) {
        var c: Class<*>? = cls
        while (c != null && c != Any::class.java) {
            if (handledClasses.add(c)) {
                val label = if (c == base) "AppsFlyerLib" else "AppsFlyerLib(${c.name})"
                val selection = HookTargets.select(Hooks.declaredMethods(c), APPSFLYER_BLOCKED)
                logUnsafe(label, selection)
                for (t in selection.targets) {
                    if (Hooks.block(t, "$label.${t.method.name}(${t.method.parameterTypes.joinToString { it.simpleName }})")) {
                        appsFlyerHooked += t.method.name
                    }
                }
            }
            if (c == base) break
            c = c.superclass
        }
    }

    private fun logUnsafe(label: String, selection: HookTargets.Selection) {
        selection.unsafe.forEach { Logger.i("blockAttribution: not blocking $label ${HookTargets.signature(it)} (no safe return value)") }
    }
}
