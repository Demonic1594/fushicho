package dev.fushicho.loader.tweaks

import dev.fushicho.loader.io.AtomicFiles
import dev.fushicho.loader.logic.LaunchClientPrefs
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.Tweak
import dev.fushicho.loader.logic.TweakResult
import java.io.File
import java.io.IOException

/**
 * Keeps Discord on its React Native app instead of Phoenix (docs/architecture.md section 7).
 *
 * Applied with the other native tweaks, inside the loader's start, which runs before Discord's
 * Application is created and so before Discord reads its preferences. It edits
 * `shared_prefs/discord_fat_client.xml` only when the file exists and doesn't already say React
 * Native (see [LaunchClientPrefs]), writing a staged copy and renaming it over the file. It logs
 * one `phoenix:` line saying what the file held and what was done.
 *
 * Android restores `<name>.xml.bak` over the file when it reads preferences (a backup means the
 * last save was cut short), so when a backup exists its text is what counts: the pinned text is
 * written to the file and the backup removed.
 */
object PinReactNative : Tweak {
    override val id = "pinReactNative"
    override val default = true

    /** Discord's data folder (`/data/user/0/com.discord`); set by the loader before the tweaks run. */
    @Volatile
    var dataDir: File? = null

    private const val UNVERIFIED = "the file and key names are unverified on this Discord"

    override fun apply(classLoader: ClassLoader): TweakResult {
        val dir = dataDir ?: return TweakResult(missing = listOf(LaunchClientPrefs.FILE), note = "Discord's data folder is unknown")
        return pin(File(dir, "shared_prefs"))
    }

    /** Does the work on the `shared_prefs` folder [prefsDir] (tests call this directly). */
    fun pin(prefsDir: File): TweakResult {
        val file = File(prefsDir, LaunchClientPrefs.FILE)
        val backup = File(prefsDir, LaunchClientPrefs.FILE + ".bak")
        val source = if (backup.isFile) backup else file
        val name = LaunchClientPrefs.FILE + if (source == backup) " (its .bak, which Android restores)" else ""

        if (!source.isFile) {
            Logger.i("phoenix: no ${LaunchClientPrefs.FILE} in Discord's shared_prefs; left alone ($UNVERIFIED)")
            return TweakResult(note = "Discord has no ${LaunchClientPrefs.FILE}: no Phoenix choice to keep on React Native")
        }
        val text = source.readText(Charsets.UTF_8)
        val plan = LaunchClientPrefs.plan(text)
        val unverified = if (plan.unexpected) "; unexpected contents: $UNVERIFIED" else ""

        val newText = plan.newText
        if (newText == null) {
            if (LaunchClientPrefs.read(text) == null) {
                Logger.w("phoenix: $name is not a preferences file; left alone$unverified")
                return TweakResult(missing = listOf(LaunchClientPrefs.KEY), note = "${LaunchClientPrefs.FILE} could not be read as preferences; left alone")
            }
            Logger.i("phoenix: $name held ${plan.held}; already on React Native, nothing to do$unverified")
            return TweakResult(found = listOf("${LaunchClientPrefs.KEY}=${LaunchClientPrefs.REACT_NATIVE}"), note = "Discord already starts its React Native app")
        }

        try {
            AtomicFiles.writeText(file, newText)
        } catch (e: IOException) {
            Logger.w("phoenix: $name held ${plan.held}; could not write it (${e.message}), Discord may start Phoenix$unverified")
            throw IOException("could not write ${LaunchClientPrefs.FILE}: ${e.message}", e)
        }
        val backupKept = source == backup && !backup.delete()
        val backupNote = when {
            source != backup -> ""
            backupKept -> ", but could not remove the .bak (Android may restore it)"
            else -> ", removed the .bak"
        }
        Logger.i("phoenix: $name held ${plan.held}; ${plan.change}$backupNote$unverified")
        return TweakResult(
            found = listOf("${LaunchClientPrefs.KEY}=${LaunchClientPrefs.REACT_NATIVE}"),
            missing = if (backupKept) listOf("${LaunchClientPrefs.FILE}.bak removed") else emptyList(),
            note = "held ${plan.held}; ${plan.change}",
        )
    }
}
