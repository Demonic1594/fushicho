package dev.fushicho.loader.logic

/** Which scripts run before Discord's bundle, in order (docs/architecture.md section 1). */
object ScriptPlan {
    enum class Kind { NATIVE, CORE, PLUGIN }

    /** @param fallback for a precompiled core: the plain one, run when this one can't be loaded. */
    data class Script(val kind: Kind, val path: String, val fallback: String? = null)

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
     * @param plainCore the plain core to fall back to when [corePath] is the precompiled one.
     */
    fun build(
        nativePath: String,
        corePath: String?,
        pluginsDir: String,
        pluginNames: Collection<String>,
        safeMode: Boolean,
        plainCore: String? = null,
    ): List<Script> {
        val scripts = arrayListOf(Script(Kind.NATIVE, nativePath))
        if (corePath == null) return scripts
        scripts += Script(Kind.CORE, corePath, plainCore)
        if (safeMode) return scripts
        val dir = pluginsDir.trimEnd('/')
        for (name in pluginOrder(pluginNames)) scripts += Script(Kind.PLUGIN, "$dir/$name")
        return scripts
    }

    /**
     * Runs [scripts] in order with [load]. A script that fails is logged and left out. When the
     * precompiled core fails the plain one runs in its place ([onFallback] is told first); when no
     * core runs, neither do the plugins: they need it and would throw while Discord starts.
     *
     * React Native reports a failure here when it can't read a file, and on its old architecture
     * also when a script throws; the new architecture runs scripts later, on its own thread.
     */
    fun run(scripts: List<Script>, onFallback: () -> Unit = {}, load: (String) -> Unit) {
        fun runs(kind: Kind, path: String): Boolean = try {
            Logger.i("Running ${kind.name.lowercase()} script $path")
            load(path)
            true
        } catch (t: Throwable) {
            Logger.e("Script $path failed", t)
            false
        }
        for (script in scripts) {
            if (runs(script.kind, script.path) || script.kind != Kind.CORE) continue
            if (script.fallback != null) {
                Logger.w("The precompiled core could not be loaded; running the plain core")
                onFallback()
                if (runs(script.kind, script.fallback)) continue
            }
            Logger.e("No core runs in this start, so no plugins either")
            return
        }
    }
}
