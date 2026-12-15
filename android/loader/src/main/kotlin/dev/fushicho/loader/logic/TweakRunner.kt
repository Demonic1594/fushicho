package dev.fushicho.loader.logic

/** A native (Kotlin) tweak, applied once at process start. */
interface Tweak {
    val id: String
    val default: Boolean

    /** Installs the tweak and says what it hooked. Must cope with missing classes (report, don't throw). */
    fun apply(classLoader: ClassLoader): TweakResult

    /**
     * The result now, for tweaks that finish hooking later (when Discord first uses a library).
     * Called each time the payload is built; [applied] is what [apply] returned.
     */
    fun current(applied: TweakResult): TweakResult = applied
}

object TweakRunner {
    data class Outcome(val id: String, val enabled: Boolean, val result: TweakResult?, val error: String?) {
        /** See [TweakReport.state]. */
        val state: String get() = TweakReport.state(enabled, result, error)
    }

    /**
     * Applies every enabled tweak; one failing tweak never stops the others. With a [skipReason]
     * (see [NativeTweakGuard]) no tweak is applied and every enabled one reports an error.
     * Logs one detail line per tweak.
     */
    fun applyAll(tweaks: List<Tweak>, config: Map<String, Any?>, classLoader: ClassLoader, skipReason: String? = null): List<Outcome> {
        val outcomes = tweaks.map { tweak ->
            val enabled = ConfigModel.isTweakEnabled(config, tweak.id, tweak.default)
            when {
                !enabled -> Outcome(tweak.id, false, null, null)
                skipReason != null -> Outcome(tweak.id, true, null, skipReason)
                else -> try {
                    Outcome(tweak.id, true, tweak.apply(classLoader), null)
                } catch (t: Throwable) {
                    Logger.e("Tweak ${tweak.id} failed and was skipped", t)
                    Outcome(tweak.id, true, null, BridgeProtocol.describe(t))
                }
            }
        }
        outcomes.forEach { Logger.i(TweakReport.detail(it)) }
        return outcomes
    }

    /**
     * [outcomes] (as [applyAll] returned them, not an earlier refresh) with each applied tweak's
     * [Tweak.current] result; a failing refresh keeps the applied one.
     */
    fun refresh(tweaks: List<Tweak>, outcomes: List<Outcome>): List<Outcome> = outcomes.map { o ->
        val tweak = tweaks.firstOrNull { it.id == o.id }
        val result = o.result
        if (tweak == null || !o.enabled || o.error != null || result == null) {
            o
        } else {
            try {
                o.copy(result = tweak.current(result))
            } catch (t: Throwable) {
                Logger.w("Tweak ${o.id}: could not read its current state", t)
                o
            }
        }
    }
}
