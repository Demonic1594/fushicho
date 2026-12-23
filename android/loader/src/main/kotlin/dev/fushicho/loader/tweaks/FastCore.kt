package dev.fushicho.loader.tweaks

import dev.fushicho.loader.logic.Tweak
import dev.fushicho.loader.logic.TweakResult
import dev.fushicho.loader.logic.TweakRunner

/**
 * Runs Fushicho's core precompiled (docs/architecture.md section 1). Nothing is hooked: the
 * choice is made each time Discord loads its bundle (Fushicho.prepareScripts), which leaves what
 * it did in [result]. This is its switch and its line on the Tweaks page.
 */
object FastCore : Tweak {
    override val id = "fastCore"
    override val default = true

    /** What was chosen for the bundle load this process saw last, null before the first. */
    @Volatile
    var result: TweakResult? = null

    override fun apply(classLoader: ClassLoader) = TweakResult(found = listOf("waiting for Discord's bundle"))

    override fun current(applied: TweakResult): TweakResult = result ?: applied

    /** Whether it is switched on and was not skipped with the other native tweaks this start. */
    fun wanted(outcomes: List<TweakRunner.Outcome>): Boolean = outcomes.any { it.id == id && it.enabled && it.error == null }
}
