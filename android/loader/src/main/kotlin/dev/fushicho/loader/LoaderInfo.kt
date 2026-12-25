package dev.fushicho.loader

/** Constants shared by the whole loader. Keep [VERSION] in sync with versionName in build.gradle.kts (checked by the build). */
object LoaderInfo {
    const val VERSION = "0.1.0"

    /** Also says which build this is: "0.1.0+e14ee25", or just [VERSION] when it wasn't built by GitHub. */
    const val FULL_VERSION = VERSION + BuildConfig.BUILD_SUFFIX
    const val TAG = "Fushicho"

    /** When this app was built: the time of its commit, in seconds. 0 when GitHub didn't build it. */
    const val BUILD: Long = BuildConfig.BUILD_NUMBER

    /** SHA-256 of the certificate that downloaded cores must be signed with, "" when this build has none. */
    const val UPDATE_CERTIFICATE: String = BuildConfig.UPDATE_CERTIFICATE

    /** Where newer cores are published (docs/architecture.md section 9). */
    const val UPDATE_URL = "https://github.com/Demonic1594/fushicho/releases/download/dev/"

    /**
     * What this loader offers a core. Raise it only when a new core could not run on the loader
     * before, together with `fushicho.needsLoader` in core/package.json: phones with an older app
     * then keep their core and are told to install the new app.
     */
    const val CONTRACT = 1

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
