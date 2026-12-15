package dev.fushicho.loader.logic

/** A native (Kotlin) tweak, applied once at process start. */
interface Tweak {
    val id: String
    val default: Boolean

    /** Installs the tweak. Must cope with missing classes (log and return). */
    fun apply(classLoader: ClassLoader)
}

object TweakRunner {
    data class Outcome(val id: String, val enabled: Boolean, val applied: Boolean, val error: String?)

    /** Applies every enabled tweak; one failing tweak never stops the others. */
    fun applyAll(tweaks: List<Tweak>, config: Map<String, Any?>, classLoader: ClassLoader): List<Outcome> =
        tweaks.map { tweak ->
            val enabled = ConfigModel.isTweakEnabled(config, tweak.id, tweak.default)
            if (!enabled) {
                Logger.i("Tweak ${tweak.id} is off")
                Outcome(tweak.id, false, false, null)
            } else {
                try {
                    tweak.apply(classLoader)
                    Outcome(tweak.id, true, true, null)
                } catch (t: Throwable) {
                    Logger.e("Tweak ${tweak.id} failed and was skipped", t)
                    Outcome(tweak.id, true, false, BridgeProtocol.describe(t))
                }
            }
        }
}
