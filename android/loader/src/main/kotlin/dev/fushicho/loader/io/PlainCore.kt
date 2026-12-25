package dev.fushicho.loader.io

import dev.fushicho.loader.logic.Logger
import java.io.File
import java.io.InputStream
import java.util.zip.ZipFile

/**
 * The packaged core as JavaScript text, `home/fushicho.js`, copied out of the loader's [apk] (or
 * [resource] when that isn't known). Most starts run the precompiled core instead (see
 * [FastCoreFiles]) and only need to know that this one is there, so [find] doesn't read it;
 * [verify] does, right before it runs.
 */
class PlainCore(apk: File?, private val entryName: String, val target: File, private val resource: () -> InputStream?) {
    /** Where the core comes from: the loader's APK, or a downloaded core ([CoreUpdates]). */
    @Volatile var source: File? = apk

    /** Its path, or null when there is none. A missing file, or one of another size, is extracted; the content isn't checked. */
    fun find(): String? = if (hasRightSize()) target.absolutePath else verify()

    /** Its path once its content is the packaged one (extracted again if not), or null when there is none. */
    fun verify(): String? {
        val ok = try {
            val from = source
            if (from != null && from.isFile) CoreExtractor.fromApk(from, entryName, target) else CoreExtractor.fromStream(resource, target)
        } catch (t: Throwable) {
            Logger.e("Could not extract the core", t)
            false
        }
        return when {
            ok -> target.absolutePath
            target.isFile -> {
                Logger.w("Using the previously extracted core")
                target.absolutePath
            }
            else -> null
        }
    }

    private fun hasRightSize(): Boolean = try {
        source != null && target.isFile && ZipFile(source!!).use { zip -> zip.getEntry(entryName)?.let { it.size > 0 && it.size == target.length() } } == true
    } catch (_: Throwable) {
        false
    }
}
