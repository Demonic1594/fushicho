package dev.fushicho.loader

import android.content.res.AssetManager
import dev.fushicho.loader.io.CoreExtractor
import dev.fushicho.loader.logic.BundleIdentity
import dev.fushicho.loader.logic.FastCorePlan
import dev.fushicho.loader.logic.Logger
import java.io.File

/**
 * Which JavaScript bundle Discord loads, for the payload's `discord.bundle` (see [BundleIdentity]).
 *
 * [ScriptInjector] records the file or asset React Native was asked to load ([loading]) just
 * before Fushicho's scripts are prepared. The OTA commit is read from Discord's bundle updater when
 * it still has its readable name (`com.discord.bundle_updater.BundleUpdater`, older Discord; idea
 * from Valenced). Discord 357 is shrunk with R8, so that class is probably renamed there
 * (unverified): the commit is then unknown and the file's size and modification time identify
 * the bundle instead.
 */
object DiscordBundle {
    private const val UPDATER = "com.discord.bundle_updater.BundleUpdater"

    @Volatile
    private var source: String? = null

    @Volatile
    private var location: String? = null

    /** The assets [location] is in, for a bundle in the APK. */
    @Volatile
    private var assets: AssetManager? = null

    @Volatile
    private var commit: String? = null

    /** Why the commit is unknown, for the log. */
    @Volatile
    private var commitNote: String? = "not looked up"

    /** Hooks the bundle updater's constructors to read its OTA commit, when the class exists. */
    fun install(classLoader: ClassLoader) {
        val cls = Hooks.findClass(UPDATER, classLoader)
        if (cls == null) {
            commitNote = "no $UPDATER in this Discord"
            return
        }
        val getter = Hooks.findMethod(cls, "getExistingOtaCommit")
        if (getter == null) {
            commitNote = "$UPDATER has no getExistingOtaCommit()"
            return
        }
        var hooked = 0
        for (ctor in cls.declaredConstructors) {
            if (Hooks.after(ctor, "BundleUpdater.<init>") { param -> readCommit(getter, param.thisObject) }) hooked++
        }
        commitNote = if (hooked > 0) "the bundle updater was not created before the bundle loaded" else "could not hook $UPDATER"
    }

    private fun readCommit(getter: java.lang.reflect.Method, updater: Any?) {
        try {
            val value = getter.invoke(updater) as? String
            commit = value
            commitNote = if (value == null) "Discord runs the APK's own bundle" else null
        } catch (t: Throwable) {
            commitNote = "getExistingOtaCommit failed: ${t.javaClass.simpleName}"
        }
    }

    /** Called by the script loader hooks: React Native is about to load [location] from a file or the APK's assets. */
    fun loading(fromFile: Boolean, location: Any?, assets: AssetManager? = null) {
        source = if (fromFile) BundleIdentity.FILE else BundleIdentity.ASSETS
        this.location = location as? String
        this.assets = assets
    }

    /** The Hermes bytecode version of the bundle being loaded, which is what this Discord runs; null when unknown. */
    fun bytecodeVersion(): Int? {
        val loc = location ?: return null
        return try {
            val input = if (source == BundleIdentity.FILE) File(loc).inputStream() else assets?.open(loc.removePrefix("assets://"))
            input?.use { FastCorePlan.versionOf(CoreExtractor.firstBytes(it, FastCorePlan.HEADER_BYTES)) }
        } catch (t: Throwable) {
            Logger.w("Could not read the start of Discord's bundle ($loc)", t)
            null
        }
    }

    /** The bundle being loaded now, or null when the loader didn't see which. Logs one `bundle:` line. */
    fun current(): BundleIdentity.Bundle? {
        val src = source ?: return null
        val loc = location ?: return null
        var size: Long? = null
        var modified: Long? = null
        if (src == BundleIdentity.FILE) {
            try {
                val f = File(loc)
                if (f.isFile) {
                    size = f.length()
                    modified = f.lastModified()
                }
            } catch (_: Throwable) {
            }
        }
        val bundle = BundleIdentity.Bundle(src, loc, size, modified, commit)
        Logger.i(BundleIdentity.logLine(bundle, commitNote))
        return bundle
    }
}
