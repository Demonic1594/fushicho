package dev.fushicho.loader

/** Constants shared by the whole loader. Keep [VERSION] in sync with versionName in build.gradle.kts (checked by the build). */
object LoaderInfo {
    const val VERSION = "0.1.0"
    const val TAG = "Fushicho"

    /** Bridge protocol version, see docs/architecture.md section 4. */
    const val BRIDGE_VERSION = 1

    /**
     * Discord's own packages. The loader injects into these, and into a separate copy of Discord
     * installed under another name only when it was embedded into that app by LSPatch (see
     * [dev.fushicho.loader.logic.Repackaged.shouldInject]). Anything else is ignored.
     */
    val TARGET_PACKAGES: Set<String> = setOf("com.discord", "com.discord.beta", "com.discord.alpha")

    /** Asset (inside the loader APK) that holds the core bundle. */
    const val CORE_ASSET = "assets/fushicho.js"
}
