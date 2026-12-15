package dev.fushicho.loader.logic

/** Which scripts run before Discord's bundle, in order (docs/architecture.md section 1). */
object ScriptPlan {
    enum class Kind { NATIVE, CORE, PLUGIN }

    data class Script(val kind: Kind, val path: String)

    /**
     * Plugin files to run: regular `*.js` names (case-sensitive), no hidden files, sorted by
     * file name using plain code-point order so the order is the same on every device/locale.
     */
    fun pluginOrder(names: Collection<String>): List<String> =
        names.filter { it.endsWith(".js") && it.length > 3 && !it.startsWith(".") }.distinct().sorted()

    /**
     * @param corePath the core to run, or null if it is unavailable. Plugins need the core,
     *   so without it they are skipped too (a plugin touching `fushicho` would throw at boot).
     * @param safeMode the core still runs (so safe mode can be switched off from Discord),
     *   but plugins are skipped.
     */
    fun build(
        nativePath: String,
        corePath: String?,
        pluginsDir: String,
        pluginNames: Collection<String>,
        safeMode: Boolean,
    ): List<Script> {
        val scripts = arrayListOf(Script(Kind.NATIVE, nativePath))
        if (corePath == null) return scripts
        scripts += Script(Kind.CORE, corePath)
        if (safeMode) return scripts
        val dir = pluginsDir.trimEnd('/')
        for (name in pluginOrder(pluginNames)) scripts += Script(Kind.PLUGIN, "$dir/$name")
        return scripts
    }
}
