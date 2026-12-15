// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

/** Names shared between the manager, the loader and LSPatch's patched-APK layout. */
object Fushicho {
    /** Package of the Xposed module that gets embedded (see docs/architecture.md). */
    const val LOADER_PACKAGE = "dev.fushicho.loader"

    /** The loader APK bundled into the manager's assets at build time. */
    const val LOADER_ASSET = "fushicho-loader.apk"

    /** GPL-3.0 text shipped in the manager's assets for the About screen. */
    const val LICENSE_ASSET = "licenses/GPL-3.0.txt"

    /** Discord packages we accept, in order of preference (architecture.md, "Names"). */
    val DISCORD_PACKAGES = listOf("com.discord", "com.discord.beta", "com.discord.alpha")

    /** Alias of the per-install signing key inside the manager's keystore. */
    const val KEY_ALIAS = "fushicho"
}

/**
 * Where LSPatch (JingMatrix/LSPatch v1.2) puts things inside a patched APK.
 *
 * Kept here as plain strings, not read from LSPatch's own `Constants` class, so that the pure logic
 * can be unit-tested without the patcher on the classpath. A test checks them against LSPatch's
 * values whenever the jar is available.
 */
object LSPatchLayout {
    /** Every patched APK (base and splits) carries the untouched original here. */
    const val ORIGINAL_APK = "assets/lspatch/origin.apk"

    /** Name used by LSPatch builds before 1.0. */
    const val LEGACY_ORIGINAL_APK = "assets/lspatch/origin_apk.bin"

    /** Embedded modules are stored as `<this><packageName>.apk` in the base APK. */
    const val MODULES_DIR = "assets/lspatch/modules/"

    /** Manifest meta-data key LSPatch adds to a patched app. */
    const val MANIFEST_META_KEY = "lspatch"

    /** LSPatch only treats an input as a split if its file name starts with this. */
    const val SPLIT_PREFIX = "split_"

    /**
     * Signature bypass level. 2 (package manager + openat) is the LSPatch manager's own default:
     * the patched app reads back Discord's original signature, which keeps libraries that check
     * the app's certificate (for example Firebase API key restrictions) working.
     */
    const val DEFAULT_SIG_BYPASS = 2
}
