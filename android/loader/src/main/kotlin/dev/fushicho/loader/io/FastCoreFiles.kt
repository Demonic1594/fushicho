package dev.fushicho.loader.io

import dev.fushicho.loader.logic.FastCorePlan
import dev.fushicho.loader.logic.Logger
import dev.fushicho.loader.logic.TweakResult
import java.io.File
import java.util.zip.ZipFile

/**
 * The files of the precompiled core (see [FastCorePlan]): takes it out of the loader's APK into
 * `home/fushicho.hbc` and keeps the note about its tries in `home/fast-core`. Whatever goes wrong
 * here, the plain core is used.
 */
class FastCoreFiles(home: File, apk: File?) {
    /** Where the precompiled core comes from: the loader's APK, or a downloaded core ([CoreUpdates]). */
    @Volatile var source: File? = apk

    private val target = File(home, "fushicho.hbc")
    private val note = File(home, "fast-core")

    /** The try of this start, until the core is heard from. */
    private var trying: FastCorePlan.Record? = null

    /** What the last [choose] did, for the tweak's report. */
    @Volatile
    var result: TweakResult = TweakResult()
        private set

    /**
     * The bytecode file to run instead of the plain core in a Discord that runs [version], or null for the plain core.
     *
     * @param canConfirm whether the core can call the loader (the bridge is there). If it can't, a
     *   try could never be crossed out and a good start would count as a failed one.
     */
    @Synchronized
    fun choose(version: Int?, canConfirm: Boolean = true): String? {
        trying = null
        val why = try {
            if (canConfirm) prepare(version) else "the loader can't hear from the core in this Discord; the plain core is used"
        } catch (t: Throwable) {
            Logger.w("The precompiled core could not be prepared", t)
            "it could not be prepared (${t.javaClass.simpleName}); the plain core is used"
        }
        result = if (why == null) TweakResult(found = listOf("bytecode $version")) else TweakResult(note = why)
        return if (why == null) target.absolutePath else null
    }

    /** Gets the file ready and writes the try down; returns null, or why the plain core is used. */
    private fun prepare(version: Int?): String? {
        if (version == null) return "Discord's bytecode version could not be read; the plain core is used"
        val name = FastCorePlan.asset(version)
        val from = source?.takeIf { it.isFile }
        val crc = from?.let { f -> ZipFile(f).use { it.getEntry(name)?.crc } }
            ?: return "Discord runs bytecode $version, which this Fushicho has no precompiled core for; the plain core is used"
        val step = FastCorePlan.next(FastCorePlan.parse(readNote()), "$version:${crc.toString(16)}")
        if (step.use) {
            CoreExtractor.fromApk(from, name, target)
            val header = target.inputStream().use { CoreExtractor.firstBytes(it, FastCorePlan.HEADER_BYTES) }
            if (FastCorePlan.versionOf(header) != version) return "the packaged bytecode is not version $version; the plain core is used"
        }
        if (!writeNote(step.record)) return "could not note the try in ${note.name}; the plain core is used"
        if (step.use) trying = step.record
        return step.why
    }

    /** The core called the loader, so it runs. Counts only when this start used the bytecode; cheap on every later call. */
    @Synchronized
    fun confirm() {
        val t = trying ?: return
        trying = null
        writeNote(FastCorePlan.Record(t.id, 0, false))
    }

    /**
     * The plain core runs in this process now (safe mode after a reload, for example): its calls
     * say nothing about an earlier try, which stays written down as not finished.
     */
    @Synchronized
    fun notUsed() {
        trying = null
    }

    /** Switched off: what was remembered is dropped, so switching it on tries again. */
    @Synchronized
    fun forget() {
        trying = null
        if (note.isFile) note.delete()
    }

    private fun readNote(): String? = try {
        if (note.isFile) note.readText(Charsets.UTF_8) else null
    } catch (_: Throwable) {
        null
    }

    // Written in place and without a disk sync: it only has to outlive Discord's process, and a
    // note cut short reads as none.
    private fun writeNote(record: FastCorePlan.Record): Boolean = try {
        note.writeText(FastCorePlan.format(record), Charsets.UTF_8)
        true
    } catch (t: Throwable) {
        Logger.w("Could not write ${note.name}", t)
        false
    }
}
