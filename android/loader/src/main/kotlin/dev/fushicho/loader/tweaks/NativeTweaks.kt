package dev.fushicho.loader.tweaks

import dev.fushicho.loader.logic.Tweak

/** Every native tweak, in the order they are applied. [PinReactNative] goes first: it must run before Discord reads its preferences. */
object NativeTweaks {
    val all: List<Tweak> = listOf(PinReactNative, BlockCrashReporting, BlockAttribution, FastCore)
}
