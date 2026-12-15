package dev.fushicho.loader.logic

/**
 * What a native tweak did (docs/architecture.md sections 2 and 7).
 *
 * [found] names the targets that were hooked (for example `AppsFlyerLib.start ×3`), [missing]
 * the targets the tweak expected but could not find or hook. A library the app simply doesn't
 * ship is neither: the tweak says so in [note].
 */
data class TweakResult(
    val found: List<String> = emptyList(),
    val missing: List<String> = emptyList(),
    val note: String? = null,
)

/** Turns tweak outcomes into states, the payload's `nativeTweaks` object and log lines. */
object TweakReport {
    const val ACTIVE = "active"
    const val PARTIAL = "partial"
    const val NOT_FOUND = "not found"
    const val OFF = "off"
    const val ERROR = "error"

    /**
     * - `off`: switched off in `config.tweaks` (or its default is off);
     * - `error`: the tweak threw, or was skipped for this start ([error] is the reason);
     * - `not found`: nothing was hooked;
     * - `partial`: something was hooked and something expected is missing;
     * - `active`: everything expected was hooked.
     */
    fun state(enabled: Boolean, result: TweakResult?, error: String?): String = when {
        !enabled -> OFF
        error != null || result == null -> ERROR
        result.found.isEmpty() -> NOT_FOUND
        result.missing.isNotEmpty() -> PARTIAL
        else -> ACTIVE
    }

    /** The note shown for an outcome: the error first, then the tweak's own note. */
    fun note(result: TweakResult?, error: String?): String? {
        val own = result?.note?.takeIf { it.isNotBlank() }
        val err = error?.takeIf { it.isNotBlank() }
        return when {
            err != null && own != null -> "$err; $own"
            err != null -> err
            else -> own
        }
    }

    /**
     * `{ "<id>": { "state", "found", "missing", "note" } }`, in the order of [outcomes].
     * An "off" tweak has empty lists and no note.
     */
    fun payload(outcomes: List<TweakRunner.Outcome>): Map<String, Any?> {
        val out = LinkedHashMap<String, Any?>()
        for (o in outcomes) {
            val off = !o.enabled
            out[o.id] = linkedMapOf(
                "state" to o.state,
                "found" to if (off) emptyList() else o.result?.found.orEmpty().toList(),
                "missing" to if (off) emptyList() else o.result?.missing.orEmpty().toList(),
                "note" to if (off) null else note(o.result, o.error),
            )
        }
        return out
    }

    /** `native tweaks: blockCrashReporting=partial blockAttribution=active` (one per start). */
    fun summary(outcomes: List<TweakRunner.Outcome>): String =
        if (outcomes.isEmpty()) "native tweaks: none"
        else "native tweaks: " + outcomes.joinToString(" ") { "${it.id}=${it.state}" }

    /** `Tweak blockAttribution: active (AppsFlyerLib.getInstance; missing: Adjust.onCreate) - note`. */
    fun detail(outcome: TweakRunner.Outcome): String {
        val sb = StringBuilder("Tweak ${outcome.id}: ${outcome.state}")
        if (outcome.enabled) {
            val found = outcome.result?.found.orEmpty()
            val missing = outcome.result?.missing.orEmpty()
            val parts = ArrayList<String>()
            if (found.isNotEmpty()) parts += found.joinToString(", ")
            if (missing.isNotEmpty()) parts += "missing: " + missing.joinToString(", ")
            if (parts.isNotEmpty()) sb.append(" (").append(parts.joinToString("; ")).append(')')
            note(outcome.result, outcome.error)?.let { sb.append(" - ").append(it) }
        }
        return sb.toString()
    }

    /**
     * Labels for hooked methods, grouped by name in first-seen order:
     * `["start", "start", "init"]` on `AppsFlyerLib` gives `AppsFlyerLib.start ×2`, `AppsFlyerLib.init`.
     */
    fun labels(owner: String, methodNames: List<String>): List<String> {
        val counts = LinkedHashMap<String, Int>()
        for (n in methodNames) counts[n] = (counts[n] ?: 0) + 1
        return counts.map { (n, c) -> if (c > 1) "$owner.$n ×$c" else "$owner.$n" }
    }
}
