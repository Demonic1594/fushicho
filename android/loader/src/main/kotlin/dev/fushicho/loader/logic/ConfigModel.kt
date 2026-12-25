package dev.fushicho.loader.logic

/**
 * `home/config.json` model (docs/architecture.md section 3), on plain maps.
 *
 * Known keys are coerced to their expected types; anything else is kept untouched so newer
 * cores (or plugins) can store their own keys.
 */
object ConfigModel {
    const val SAFE_MODE = "safeMode"
    const val DEV_CORE = "devCore"
    const val TWEAKS = "tweaks"
    const val PLUGINS = "plugins"
    const val DISABLED = "disabled"
    const val SETTINGS = "settings"
    const val THEMES = "themes"
    const val UPDATES = "updates"
    private val THEME_KEY = Regex("[a-z0-9][a-z0-9-]{0,60}")

    fun defaults(): MutableMap<String, Any?> = normalize(null).config

    class Result(val config: MutableMap<String, Any?>, val changed: Boolean)

    /** Returns a normalized deep copy of [input] (`null` gives the defaults). */
    fun normalize(input: Map<String, Any?>?): Result {
        var changed = input == null
        @Suppress("UNCHECKED_CAST")
        val config = (JsonValues.toPlain(input ?: emptyMap<String, Any?>()) as Map<String, Any?>).toMutableMap()

        for (key in listOf(SAFE_MODE, DEV_CORE)) {
            if (config[key] !is Boolean) {
                config[key] = false
                changed = true
            }
        }

        val tweaks = config[TWEAKS] as? Map<*, *>
        val cleanTweaks = LinkedHashMap<String, Any?>()
        tweaks?.forEach { (k, v) -> if (k is String && v is Boolean) cleanTweaks[k] = v }
        if (tweaks == null || cleanTweaks.size != tweaks.size) changed = true
        config[TWEAKS] = cleanTweaks

        val plugins = config[PLUGINS] as? Map<*, *>
        if (plugins == null) changed = true
        val cleanPlugins = LinkedHashMap<String, Any?>()
        plugins?.forEach { (k, v) -> cleanPlugins[k as String] = v }

        val disabled = cleanPlugins[DISABLED] as? List<*>
        val cleanDisabled = disabled.orEmpty().filterIsInstance<String>().distinct()
        if (disabled == null || cleanDisabled.size != disabled.size) changed = true
        cleanPlugins[DISABLED] = ArrayList(cleanDisabled)

        if (cleanPlugins[SETTINGS] !is Map<*, *>) {
            cleanPlugins[SETTINGS] = LinkedHashMap<String, Any?>()
            changed = true
        }
        config[PLUGINS] = cleanPlugins

        return Result(config, changed)
    }

    fun isSafeMode(config: Map<String, Any?>): Boolean = config[SAFE_MODE] == true

    fun isDevCore(config: Map<String, Any?>): Boolean = config[DEV_CORE] == true

    /** Whether the loader may ask for a newer core by itself. */
    fun isAutoUpdate(config: Map<String, Any?>): Boolean = (config[UPDATES] as? Map<*, *>)?.get("auto") != false

    /** The theme that is on (a file name without its ending), or null. The core keeps the list (core/src/themes). */
    fun activeTheme(config: Map<String, Any?>): String? =
        ((config[THEMES] as? Map<*, *>)?.get("on") as? String)?.takeIf(THEME_KEY::matches)

    /** A tweak missing from `tweaks` (or with a non-boolean value) uses its own default. */
    fun isTweakEnabled(config: Map<String, Any?>, id: String, default: Boolean): Boolean =
        ((config[TWEAKS] as? Map<*, *>)?.get(id) as? Boolean) ?: default
}
