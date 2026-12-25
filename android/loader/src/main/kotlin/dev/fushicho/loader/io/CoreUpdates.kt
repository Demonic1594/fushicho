package dev.fushicho.loader.io

import dev.fushicho.loader.bridge.UpdateHost
import dev.fushicho.loader.logic.CoreUpdatePlan
import dev.fushicho.loader.logic.CoreUpdatePlan.Info
import dev.fushicho.loader.logic.CoreUpdatePlan.Phase
import dev.fushicho.loader.logic.CoreUpdatePlan.Record
import dev.fushicho.loader.logic.Logger
import java.io.File
import java.io.IOException
import java.util.zip.ZipFile

/**
 * Downloaded cores (see [CoreUpdatePlan]), kept in `home/update`:
 *  - `core.zip`: the core in use or ready for the next start. It holds the same entries as the app
 *    (`assets/fushicho.js`, `assets/fushicho.<version>.hbc`), so the same code extracts them, and `core.json`;
 *  - `state`: how its starts went; `skip`: the build that isn't wanted again;
 *  - `checked`: `<ms> <app build>` of the last check that worked.
 *
 * Whatever goes wrong here, the app's own core runs.
 *
 * @param builtIn the core in the app. Build 0 (an app that GitHub didn't build) never updates.
 * @param certificate fingerprint of the certificate downloads must be signed with ([SignedZip]).
 * @param fetch gets a published file by name: at most so many bytes, into this file; throws when it can't.
 */
class CoreUpdates(
    home: File,
    private val builtIn: Info,
    private val certificate: String,
    private val fetch: (name: String, limit: Long, into: File) -> Unit,
    private val now: () -> Long = System::currentTimeMillis,
) : UpdateHost {
    private val dir = File(home, "update")
    private val zip = File(dir, "core.zip")
    private val stateFile = File(dir, "state")
    private val skipFile = File(dir, "skip")
    private val checkedFile = File(dir, "checked")

    private val why: String? = when {
        builtIn.build <= 0 -> "this Fushicho wasn't built by GitHub, so it can't tell which core is newer"
        certificate.isEmpty() -> "this Fushicho was built without the key that signs updates"
        else -> null
    }

    /** The downloaded core that runs in this process, or null for the app's own. */
    @Volatile private var active: Info? = null

    /** The build this process wrote down as being tried, so that a reload isn't taken for a failed start. */
    private var triedHere = 0L
    private var beforeTry: Record? = null

    @Volatile private var note: String? = null
    @Volatile private var error: String? = null
    @Volatile private var checking = false
    private val checkLock = Any()

    /**
     * The file to take this start's core from, or null for the app's own. Called before every
     * start and reload; [heard], [bootOk] or [notUsed] say how it went.
     */
    @Synchronized
    fun choose(lastStartCrashed: Boolean): File? {
        active = null
        note = null
        if (why != null || !zip.isFile) return null
        return try {
            val info = readInfo(zip)
            if (info.build <= builtIn.build || info.needsLoader > builtIn.needsLoader) {
                Logger.i("Core update: ${info.version} is no longer needed, the app has ${builtIn.version}")
                forget()
                return null
            }
            val last = CoreUpdatePlan.parse(readText(stateFile))
            if (triedHere == info.build && last?.build == info.build) return use(info)
            val step = CoreUpdatePlan.next(last, info.build, lastStartCrashed)
            note = step.why
            if (step.why != null) Logger.w("Core update ${info.version}: ${step.why}")
            if (step.drop) {
                skip(info.build)
                forget()
            } else {
                beforeTry = last
                // Without the note a core that can't start would be tried for ever.
                if (!writeText(stateFile, CoreUpdatePlan.format(step.record))) return null
                if (step.use) {
                    triedHere = info.build
                    phaseHere = null
                }
            }
            if (step.use) use(info) else null
        } catch (t: Throwable) {
            Logger.w("The downloaded core can't be used and was removed", t)
            note = "the downloaded core was damaged; the built-in one is used"
            forget()
            null
        }
    }

    private fun use(info: Info): File {
        active = info
        Logger.i("Core update: running ${info.version} (built in: ${builtIn.version})")
        return zip
    }

    /** This start runs the app's own core after all: what was written down for the download is taken back. */
    @Synchronized
    fun notUsed(reason: String) {
        if (active == null) return
        active = null
        note = reason
        triedHere = 0
        val before = beforeTry
        if (before == null) stateFile.delete() else writeText(stateFile, CoreUpdatePlan.format(before))
    }

    /** The core called the loader, so it runs. Cheap on every later call. */
    fun heard() {
        if (active != null) reached(Phase.HEARD)
    }

    /** Discord finished starting with this core. */
    fun bootOk() {
        if (active != null) reached(Phase.GOOD)
    }

    /** How far the build in [triedHere] got; it only goes up. */
    @Volatile private var phaseHere: Phase? = null

    private fun reached(phase: Phase) {
        if (phaseHere == phase || phaseHere == Phase.GOOD) return
        synchronized(this) {
            val info = active ?: return
            val last = CoreUpdatePlan.parse(readText(stateFile))?.takeIf { it.build == info.build } ?: return
            phaseHere = phase
            if (last.phase == Phase.GOOD) return
            writeText(stateFile, CoreUpdatePlan.format(Record(info.build, if (phase == Phase.GOOD) 0 else last.failures, phase)))
        }
    }

    /** Whether it is time to ask again. */
    fun due(): Boolean {
        val at = lastCheck()?.first ?: return why == null
        return why == null && (now() < at || now() - at >= CoreUpdatePlan.CHECK_EVERY_MS)
    }

    /**
     * Asks for a newer core and gets it ready for the next start. Blocks while it downloads; how it
     * went is in [state].
     * @param byHand also takes a build that was removed before (after failed starts, or by [useBuiltIn]).
     */
    fun check(byHand: Boolean = false) {
        if (why != null) return
        synchronized(checkLock) {
            checking = true
            val hint = File(dir, "core.json.new")
            val fresh = File(dir, "core.zip.new")
            try {
                if (!dir.isDirectory && !dir.mkdirs() && !dir.isDirectory) throw IOException("the folder $dir can't be made")
                fetch(HINT_FILE, HINT_MAX, hint)
                // Not signed: it only says whether the big file is worth getting.
                val offered = CoreUpdatePlan.parseInfo(hint.readText(Charsets.UTF_8)) ?: throw IOException("the update information can't be read")
                val tooNew = offered.needsLoader > builtIn.needsLoader
                val appBuild = if (tooNew) maxOf(offered.appBuild, offered.build) else offered.appBuild
                val have = maxOf(builtIn.build, synchronized(this) { stored()?.build ?: 0 })
                val skipped = if (byHand) 0 else readText(skipFile)?.trim()?.toLongOrNull() ?: 0
                if (!tooNew && offered.build > have && offered.build != skipped) get(fresh, have)
                writeText(checkedFile, "${now()} $appBuild")
                error = null
            } catch (t: Throwable) {
                error = t.message ?: t.javaClass.simpleName
                Logger.w("Core update: the check failed: $error")
            } finally {
                hint.delete()
                fresh.delete()
                checking = false
            }
        }
    }

    override fun checkNow() {
        checkInBackground(byHand = true)
    }

    /** Starts [check] on a thread of its own; null when one is running already. */
    fun checkInBackground(byHand: Boolean): Thread? {
        synchronized(this) {
            if (checking || why != null) return null
            checking = true
        }
        return background("fushicho-update") { check(byHand) }
    }

    /** Asks now and then while Discord runs, as long as [allowed] says so. */
    fun keepChecking(firstAfterMs: Long, allowed: () -> Boolean) {
        if (why != null) return
        background("fushicho-updates") {
            Thread.sleep(firstAfterMs)
            while (true) {
                try {
                    if (due() && allowed()) check()
                } catch (t: Throwable) {
                    Logger.w("Core update: the check failed", t)
                }
                Thread.sleep(CoreUpdatePlan.CHECK_EVERY_MS / 6)
            }
        }
    }

    private fun background(name: String, work: () -> Unit): Thread = Thread({
        try {
            work()
        } catch (_: InterruptedException) {
        }
    }, name).apply {
        isDaemon = true
        priority = Thread.MIN_PRIORITY
        start()
    }

    private fun get(fresh: File, have: Long) {
        fetch(ZIP_FILE, ZIP_MAX, fresh)
        SignedZip.verify(fresh, certificate, setOf(INFO_ENTRY, CORE_ENTRY))
        val info = readInfo(fresh)
        // From here on only what was signed counts: an old, once signed core must not come back.
        if (info.build <= have) throw IOException("the signed core (${info.version}) is not newer than the one here")
        if (info.needsLoader > builtIn.needsLoader) throw IOException("the signed core (${info.version}) needs a newer app")
        synchronized(this) {
            if (!fresh.renameTo(zip)) throw IOException("the download can't be put in place")
            skipFile.delete()
        }
        Logger.i("Core update: ${info.version} is ready for the next start")
    }

    /** Removes the download; from the next start on the app's own core runs, until a newer build than this one comes. */
    @Synchronized
    override fun useBuiltIn() {
        stored()?.let { skip(it.build) }
        forget()
    }

    /** For the bridge and the settings page. */
    override fun state(): Map<String, Any?> {
        val running = active
        val stored = synchronized(this) { stored() }
        val last = lastCheck()
        return linkedMapOf(
            "supported" to (why == null),
            "note" to (why ?: note),
            "builtIn" to describe(builtIn, "built-in"),
            "running" to if (running != null) describe(running, "update") else describe(builtIn, "built-in"),
            "ready" to stored?.takeIf { it.build != running?.build && it.build > builtIn.build }?.let { describe(it, "update") },
            "checking" to checking,
            "checkedAt" to last?.first?.toDouble(),
            "newApp" to (why == null && last != null && last.second > builtIn.appBuild),
            "appBuild" to (last?.second ?: 0L).toDouble(),
            "error" to error,
        )
    }

    private fun describe(i: Info, source: String) = linkedMapOf<String, Any?>("version" to i.version, "build" to i.build.toDouble(), "source" to source)

    private fun stored(): Info? = try {
        if (zip.isFile) readInfo(zip) else null
    } catch (_: Throwable) {
        null
    }

    private fun readInfo(file: File): Info = ZipFile(file).use { z ->
        val entry = z.getEntry(INFO_ENTRY) ?: throw IOException("$INFO_ENTRY is missing")
        val bytes = z.getInputStream(entry).use { CoreExtractor.firstBytes(it, HINT_MAX.toInt()) }
        CoreUpdatePlan.parseInfo(String(bytes, Charsets.UTF_8)) ?: throw IOException("$INFO_ENTRY can't be read")
    }

    private fun lastCheck(): Pair<Long, Long>? {
        val parts = readText(checkedFile)?.trim()?.split(' ') ?: return null
        return Pair(parts.getOrNull(0)?.toLongOrNull() ?: return null, parts.getOrNull(1)?.toLongOrNull() ?: 0)
    }

    private fun skip(build: Long) {
        writeText(skipFile, build.toString())
    }

    private fun forget() {
        zip.delete()
        stateFile.delete()
        triedHere = 0
    }

    private fun readText(file: File): String? = try {
        if (file.isFile) file.readText(Charsets.UTF_8) else null
    } catch (_: Throwable) {
        null
    }

    private fun writeText(file: File, text: String): Boolean = try {
        AtomicFiles.writeText(file, text, sync = false)
        true
    } catch (t: Throwable) {
        Logger.w("Could not write ${file.name}", t)
        false
    }

    private companion object {
        const val HINT_FILE = "fushicho-core.json"
        const val ZIP_FILE = "fushicho-core.zip"
        const val INFO_ENTRY = "core.json"
        const val CORE_ENTRY = "assets/fushicho.js"
        const val HINT_MAX = 16 * 1024L
        const val ZIP_MAX = 16 * 1024 * 1024L
    }
}
