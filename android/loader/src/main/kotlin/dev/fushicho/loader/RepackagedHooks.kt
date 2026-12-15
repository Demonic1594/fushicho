package dev.fushicho.loader

import android.content.res.Resources
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.Repackaged
import java.io.File

/**
 * Hooks for a separate copy of Discord (installed under another package name, see
 * [Repackaged]). Only installed when the app's package is not one of [LoaderInfo.TARGET_PACKAGES];
 * each hook only rewrites names that would otherwise point at nothing, or at the official app:
 *
 * - `Resources.getIdentifier` under the installed package name is looked up under Discord's
 *   resource package instead (React Native finds images and strings this way);
 * - `androidx.core.content.FileProvider.getUriForFile` with an authority in Discord's namespace
 *   uses the renamed authority, so shared files are served by this app's own provider (if Discord
 *   hard-codes it; when the class or method is missing or renamed, nothing is hooked).
 */
object RepackagedHooks {
    private const val FILE_PROVIDER = "androidx.core.content.FileProvider"

    @Volatile private var original: String? = null

    fun install(host: String, appIcon: Int, classLoader: ClassLoader) {
        Logger.i("Separate copy: $host is not one of Discord's packages; installing name fixes")
        val getIdentifier = Hooks.findMethod(Resources::class.java, "getIdentifier", String::class.java, String::class.java, String::class.java)
        if (getIdentifier != null) {
            Hooks.before(getIdentifier, "Resources.getIdentifier (separate copy)") { param ->
                val res = param.thisObject as? Resources ?: return@before
                val original = originalPackage(res, host, appIcon) ?: return@before
                Repackaged.qualifiedName(param.args[0] as? String, host, original)?.let { param.args[0] = it }
                Repackaged.identifierPackage(param.args[2] as? String, host, original)?.let { param.args[2] = it }
            }
        }

        val provider = Hooks.findClass(FILE_PROVIDER, classLoader)
        val methods = provider?.declaredMethods?.filter {
            it.name == "getUriForFile" && it.parameterTypes.size >= 3 &&
                it.parameterTypes[1] == String::class.java && it.parameterTypes[2] == File::class.java
        }.orEmpty()
        if (methods.isEmpty()) Logger.i("FileProvider.getUriForFile not found; shared files keep their authority")
        for (method in methods) {
            Hooks.before(method, "FileProvider.getUriForFile (separate copy)") { param ->
                Repackaged.authority(param.args[1] as? String, host, LoaderInfo.TARGET_PACKAGES)?.let { param.args[1] = it }
            }
        }
    }

    /** Discord's resource package (the package of the app's icon resource), cached once found. Null leaves lookups alone. */
    private fun originalPackage(res: Resources, host: String, appIcon: Int): String? {
        original?.let { return it }
        // Only the app's own resources (package id 0x7f), never the framework's.
        if (appIcon == 0 || appIcon ushr 24 != 0x7f) return null
        val name = try {
            res.getResourcePackageName(appIcon)
        } catch (_: Resources.NotFoundException) {
            return null // Not the app's own Resources (for example the system's); try again later.
        }
        // Only one of Discord's own names: anything else would send lookups somewhere unexpected.
        if (name == null || name == host || name !in LoaderInfo.TARGET_PACKAGES) return null
        Logger.i("Separate copy: resources are under $name")
        original = name
        return name
    }
}
