package dev.fushicho.loader.tweaks

import dev.fushicho.loader.logic.Tweak

/** Every native tweak, in the order they are applied. */
object NativeTweaks {
    val all: List<Tweak> = listOf(BlockCrashReporting, BlockAttribution)
}
