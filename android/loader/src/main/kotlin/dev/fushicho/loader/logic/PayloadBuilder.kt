package dev.fushicho.loader.logic

/** Builds `home/native.js` (docs/architecture.md section 2). */
object PayloadBuilder {
    const val GLOBAL = "__fushicho_native"
    const val THEME_GLOBAL = "__fushicho_theme"

    fun build(
        loaderVersion: String,
        bridgeVersion: Int,
        config: Map<String, Any?>,
        versionName: String?,
        versionCode: Long?,
        homePath: String,
        pluginsPath: String,
        safeModeReason: String?,
        /** [TweakReport.payload] of the native tweaks' outcomes. */
        nativeTweaks: Map<String, Any?> = emptyMap(),
        /** [BundleIdentity.payload] of the JavaScript bundle Discord is loading, or null when unknown. */
        bundle: Map<String, Any?>? = null,
        /** `System.currentTimeMillis()` when the loader started in Discord's process (`Date.now()` in JS). */
        startedAt: Long? = null,
        /** [SystemColors.read] output, or null to leave `syscolors` out (before Android 12, or it failed). */
        syscolors: Map<String, List<String>>? = null,
        /** The text of `themes/active.json` when a theme is on: the core needs it before Discord's code runs. */
        theme: String? = null,
        /** [dev.fushicho.loader.NativeTheme.note]. */
        nativeTheme: String? = null,
        /** Android confirmed that the start before this one crashed before `boot.ok` ([dev.fushicho.loader.io.BootGuard.takeCrash]). */
        lastStartCrashed: Boolean = false,
        /** [dev.fushicho.loader.CustomFonts]: its key and note, or null while no font is on. */
        nativeFonts: Map<String, Any?>? = null,
    ): String {
        val payload = linkedMapOf<String, Any?>(
            "loaderVersion" to loaderVersion,
            "config" to config,
            "discord" to linkedMapOf("versionName" to versionName, "versionCode" to versionCode, "bundle" to bundle),
            "paths" to linkedMapOf("home" to homePath, "plugins" to pluginsPath),
            "safeModeReason" to safeModeReason,
            "bridge" to linkedMapOf("version" to bridgeVersion),
            "nativeTweaks" to nativeTweaks,
            "startedAt" to startedAt,
        )
        if (syscolors != null) payload["syscolors"] = syscolors
        if (lastStartCrashed) payload["lastStartCrashed"] = true
        if (nativeTheme != null) payload["nativeTheme"] = nativeTheme
        if (nativeFonts != null) payload["nativeFonts"] = nativeFonts
        // Parsed with JSON.parse rather than written as an object literal, so a stored "__proto__"
        // key stays an ordinary key. U+2028/U+2029 are escaped for engines older than ES2019.
        // The config is one level down here, so every config that could be stored still fits.
        val payloadLine = "globalThis.$GLOBAL = JSON.parse(${literal(JsonValues.stringify(payload, wrapped = 1))});\n"
        // Only text here: the core parses it when it needs it, and a broken file breaks nothing else.
        return if (theme == null) payloadLine else payloadLine + "globalThis.$THEME_GLOBAL = ${literal(theme)};\n"
    }

    private fun literal(text: String): String =
        org.json.JSONObject.quote(text).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
}
