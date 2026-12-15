package dev.fushicho.loader.logic

/**
 * Rules for a Discord installed under another package name (the manager's experimental "install
 * beside the official Discord"). The manager renames the package, provider authorities and
 * permissions in the manifest, but Discord's code and resources still carry the original names.
 * Pure functions; the hooks are in [dev.fushicho.loader.RepackagedHooks].
 */
object Repackaged {
    private val PACKAGE = Regex("^[a-zA-Z][a-zA-Z0-9_]*(\\.[a-zA-Z][a-zA-Z0-9_]*)+$")

    /**
     * Whether the loader starts in [pkg]: one of Discord's own packages ([targets]), or any app the
     * loader was embedded into by LSPatch. LSPatch extracts embedded modules into the app's own
     * data folder (`<dataDir>/cache/lspatch/<module>/`), so a [modulePath] inside [dataDir] means
     * this very app was patched with Fushicho on purpose. When the loader is an ordinary Xposed
     * module (LSPosed), its path is its own APK and only [targets] count.
     */
    fun shouldInject(pkg: String, targets: Set<String>, dataDir: String?, modulePath: String?): Boolean {
        if (pkg in targets) return true
        if (!PACKAGE.matches(pkg) || modulePath.isNullOrEmpty() || ".." in modulePath) return false
        if (!dataDir.isNullOrEmpty() && modulePath.startsWith(dataDir.trimEnd('/') + "/")) return true
        // The same folder under its other names (/data/data/<pkg> is /data/user/0/<pkg>).
        return Regex("^/data/(data|user/\\d+|user_de/\\d+)/${Regex.escape(pkg)}/").containsMatchIn(modulePath)
    }

    /** True when [pkg] is not one of Discord's own packages (a separate copy). */
    fun isRepackaged(pkg: String, targets: Set<String>) = pkg !in targets

    /**
     * `Resources.getIdentifier(name, type, defPackage)`: the resource table keeps Discord's
     * package name ([original]), so a lookup under the installed name ([host], typically
     * `context.getPackageName()`) would find nothing. Returns the package to use instead, or null
     * to leave the argument alone.
     */
    fun identifierPackage(defPackage: String?, host: String, original: String?): String? =
        if (original != null && original != host && defPackage == host) original else null

    /** The same for a qualified name "host:type/entry"; null to leave it alone. */
    fun qualifiedName(name: String?, host: String, original: String?): String? =
        if (original != null && original != host && name != null && name.startsWith("$host:")) original + name.substring(host.length) else null

    /**
     * A content provider authority built from Discord's own package name (for example
     * "com.discord.fileprovider"), mapped to the renamed one ("<host>.fileprovider") that the
     * manager put in the manifest. Null when it needs no change (not in Discord's namespace, or
     * not a separate copy). The longest of [targets] wins ("com.discord.beta.x" stays in beta's).
     */
    fun authority(authority: String?, host: String, targets: Set<String>): String? {
        if (authority == null || host in targets) return null
        val old = targets.sortedByDescending { it.length }.firstOrNull { authority == it || authority.startsWith("$it.") } ?: return null
        return host + authority.substring(old.length)
    }
}
