// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import dev.fushicho.manager.core.ApkZip
import dev.fushicho.manager.core.DiscordState
import dev.fushicho.manager.core.Fushicho
import dev.fushicho.manager.core.InstallLogFormat
import dev.fushicho.manager.core.InstallLogStore
import dev.fushicho.manager.core.InstallPlans
import dev.fushicho.manager.core.KnownSigners
import dev.fushicho.manager.core.LoaderBuild
import dev.fushicho.manager.core.LogEnvironment
import dev.fushicho.manager.core.ReadyApks
import dev.fushicho.manager.core.RunLogIds
import dev.fushicho.manager.core.RunOutcome
import dev.fushicho.manager.core.RunSteps
import dev.fushicho.manager.core.StatusText
import dev.fushicho.manager.core.StepGroup
import dev.fushicho.manager.core.StepText
import dev.fushicho.manager.core.WorkFiles
import java.io.File
import java.util.concurrent.CopyOnWriteArraySet
import java.util.concurrent.atomic.AtomicInteger

/** Process-wide job state, so a recreated activity and the foreground service see the running job. */
object State {
    @Volatile var busy = false
        private set
    @Volatile var status = ""
        private set
    @Volatile var percent = -1
        private set

    /** How the last job ended; null while running or when it ended without a result worth a notification. */
    @Volatile var outcome: RunOutcome? = null
        private set

    /** The steps of the current (or last) run, shown as a list. */
    @Volatile var steps: RunSteps? = null

    /** Android's install dialog was opened for the current run and hasn't answered yet. */
    @Volatile var installDialogOpen = false

    /** The package the last successful install went to (the home screen's "Open Discord"). */
    @Volatile var installedPackage: String? = null

    private val listeners = CopyOnWriteArraySet<() -> Unit>()
    private val visible = AtomicInteger()
    private val lines = ArrayDeque<String>()

    /** True while one of the manager's activities is started (on screen). */
    val appVisible: Boolean get() = visible.get() > 0

    fun onActivityStarted() = visible.incrementAndGet()
    fun onActivityStopped() = visible.updateAndGet { (it - 1).coerceAtLeast(0) }

    fun addListener(l: () -> Unit) = listeners.add(l)
    fun removeListener(l: () -> Unit) = listeners.remove(l)

    fun begin() {
        busy = true
        installDialogOpen = false
        percent = -1
        outcome = null
        status = "Working…"
        notifyChanged()
    }

    fun progress(label: String, value: Int) {
        status = label
        percent = value
        notifyChanged()
    }

    fun end(message: String, result: RunOutcome? = null) {
        busy = false
        installDialogOpen = false
        status = message
        percent = -1
        outcome = result
        log(message)
    }

    fun log(line: String) {
        Log.i("FushichoManager", line)
        synchronized(lines) {
            lines.addLast(line)
            while (lines.size > MAX_LINES) lines.removeFirst()
        }
        RunRecorder.line(line)
        notifyChanged()
    }

    fun logText(): String = synchronized(lines) { lines.joinToString("\n") }

    fun changed() = notifyChanged()

    private fun notifyChanged() = listeners.forEach { it() }

    private const val MAX_LINES = 400
}

/**
 * Writes each run's install log (see [InstallLogFormat]) to no-backup storage. The patch half is
 * written as it goes; the install half is written into the same file, also when its result arrives
 * in a new process (the log's id is kept in SharedPreferences next to [Pending]).
 */
object RunRecorder {
    private const val PREFS = "run_log"
    private const val MAX_RUN_LINES = 3000

    private val lock = Any()
    private var id = 0L
    private var startedAt = 0L
    private var env: LogEnvironment? = null
    private var patchLines = ArrayList<String>()
    private var installLines = ArrayList<String>()
    private var inInstall = false
    private var active = false
    private var errorText: String? = null

    /** Text of the install section written by an earlier process for the same run, kept on resume. */
    private var earlierInstall: String? = null

    fun store(context: Context) = InstallLogStore(File(context.noBackupFilesDir, "install-logs"))

    fun line(text: String) = synchronized(lock) {
        if (!active) return@synchronized
        val target = if (inInstall) installLines else patchLines
        if (target.size < MAX_RUN_LINES) target.add(text)
    }

    /** Starts the log of a patch run. Reads the phone's state, so call it off the main thread. */
    fun beginPatch(context: Context, source: String, options: PatchOptions) {
        val environment = environment(context, source, options)
        synchronized(lock) {
            val s = store(context)
            id = InstallLogStore.newId(System.currentTimeMillis()) { s.fileFor(it).exists() }
            startedAt = id
            env = environment
            patchLines = ArrayList()
            installLines = ArrayList()
            inInstall = false
            active = true
            errorText = null
            earlierInstall = null
            logIds(context).started(id)
        }
        savePatch(context, RunOutcome.RUNNING)
    }

    /** Rewrites the patch half (called on every step change, so a killed process keeps most of it). */
    fun savePatch(context: Context, outcome: RunOutcome, error: Throwable? = null) {
        val text = synchronized(lock) {
            if (!active || inInstall) return
            if (error != null) {
                errorText = if (error is UserFacingException) error.message else Log.getStackTraceString(error)
            }
            InstallLogFormat.patchLog(
                startedAt, outcome, env ?: return, patchSteps(), patchLines.toList(), errorText,
            )
        }
        write(context, id, text)
        if (outcome != RunOutcome.RUNNING) runCatching { store(context).prune() }
    }

    /**
     * Starts the install half. [sameRun]: the patch half of this process's run just finished and the
     * install follows it. Otherwise this is a new install attempt with a log of its own.
     */
    fun beginInstall(context: Context, sameRun: Boolean, source: String) {
        if (sameRun && synchronized(lock) { active && !inInstall }) {
            synchronized(lock) {
                inInstall = true
                installLines = ArrayList()
                logIds(context).installing(id)
            }
            return
        }
        val environment = environment(context, source, null)
        synchronized(lock) {
            val s = store(context)
            id = InstallLogStore.newId(System.currentTimeMillis()) { s.fileFor(it).exists() }
            startedAt = id
            env = environment
            patchLines = arrayListOf("Installing APK files that were patched earlier.")
            installLines = ArrayList()
            errorText = null
            earlierInstall = null
            active = true
            inInstall = false
            logIds(context).started(id)
            logIds(context).installing(id)
        }
        savePatch(context, RunOutcome.PATCHED)
        synchronized(lock) { inInstall = true }
    }

    /**
     * An install or uninstall result arrived. If this process didn't start the install (it was
     * restarted while Android's dialog was open), or another run began since, the log of the run
     * that started it is picked up from storage.
     */
    fun resumeIfNeeded(context: Context) {
        synchronized(lock) {
            if (active && inInstall) return
            val saved = logIds(context).ofLastInstall()
            if (saved <= 0) return
            val existing = store(context).read(saved) ?: return
            id = saved
            active = true
            inInstall = true
            installLines = arrayListOf("(The manager was closed or restarted before Android was done.)")
            earlierInstall = existing.substringAfter("\n${InstallLogFormat.INSTALL_MARKER}\n", "").trimEnd().ifEmpty { null }
        }
    }

    fun saveInstall(context: Context, outcome: RunOutcome) {
        val s = store(context)
        val (runId, section) = synchronized(lock) {
            if (!active || !inInstall) return
            val now = buildString {
                earlierInstall?.let { append(it).append("\n\n") }
                append(installSteps()).append("\n\n")
                append(installLines.joinToString("\n"))
            }
            id to now
        }
        val existing = s.read(runId) ?: return
        write(context, runId, InstallLogFormat.withInstallSection(existing, outcome, section))
        if (outcome != RunOutcome.RUNNING) runCatching { s.prune() }
    }

    private fun patchSteps(): String =
        State.steps?.rows()?.filter { it.id.group != StepGroup.INSTALL }?.let(StepText::render).orEmpty()

    private fun installSteps(): String =
        State.steps?.rows()?.filter { it.id.group == StepGroup.INSTALL }?.let(StepText::render).orEmpty()

    private fun logIds(context: Context): RunLogIds {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        return RunLogIds({ prefs.getLong(it, 0) }, { key, id -> prefs.edit().putLong(key, id).commit() })
    }

    private fun write(context: Context, runId: Long, text: String) {
        try {
            store(context).write(runId, text)
        } catch (e: Exception) {
            Log.w("FushichoManager", "Couldn't save the install log", e)
        }
    }

    private fun environment(context: Context, source: String, options: PatchOptions?): LogEnvironment {
        val work = Workspace(context)
        val found = runCatching { DiscordInfo.find(context.packageManager, work.scratch) }.getOrNull()
        val keySha = runCatching { PatchJob.existingKeySha(work) }.getOrNull()
        val state = InstallPlans.state(found?.summary, keySha)
        return LogEnvironment(
            managerVersion = managerVersion(context),
            loaderVersion = runCatching { LoaderInfo.bundled(context)?.version }.getOrNull() ?: "missing",
            discord = StatusText.forLog(found?.summary, state),
            device = "${Build.MANUFACTURER} ${Build.MODEL} (${Build.DEVICE})",
            android = "${Build.VERSION.RELEASE} (API ${Build.VERSION.SDK_INT}, patch ${Build.VERSION.SECURITY_PATCH})",
            soc = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) "${Build.SOC_MANUFACTURER} ${Build.SOC_MODEL}" else null,
            abis = Build.SUPPORTED_ABIS.joinToString(),
            freeStorage = WorkFiles.human(runCatching { PatchJob.freeBytes(context, work.root) }.getOrDefault(-1)),
            options = options?.describe() ?: "(as patched earlier)",
            source = source,
        )
    }

    fun managerVersion(context: Context): String = runCatching {
        @Suppress("DEPRECATION")
        val info = context.packageManager.getPackageInfo(context.packageName, 0)
        "${info.versionName} (${info.longVersionCode})"
    }.getOrDefault("unknown")
}

/**
 * Discord's signing certificates learned on this phone (see [KnownSigners]), and whether the
 * Discord this manager last installed was patched from files whose signer was confirmed.
 */
object SignerStore {
    private const val PREFS = "signers"

    fun known(context: Context, pkg: String): Set<String> =
        KnownSigners.decode(prefs(context).getString("known.$pkg", null))

    fun learn(context: Context, pkg: String, signers: Set<String>): Boolean {
        if (signers.isEmpty()) return false
        val before = known(context, pkg)
        val after = KnownSigners.merge(before, signers)
        if (after == before) return false
        prefs(context).edit().putString("known.$pkg", KnownSigners.encode(after)).apply()
        return true
    }

    /**
     * Remembers the signer of an official Discord the Play Store installed on the phone (see
     * [KnownSigners.mayLearnFromInstalled]). Returns a log line when something was learned.
     */
    fun learnFromInstalled(context: Context, found: FoundDiscord, state: DiscordState): String? {
        val pkg = found.summary.packageName
        val fromPlay = DiscordInfo.installerOf(context.packageManager, pkg) == KnownSigners.PLAY_STORE
        if (!KnownSigners.mayLearnFromInstalled(state, fromPlay)) return null
        if (!learn(context, pkg, found.summary.signerSha256)) return null
        return "Learned Discord's signing certificate from the official app installed by the Play Store"
    }

    fun lastPatchConfirmed(context: Context, pkg: String): Boolean =
        prefs(context).getBoolean("confirmed.$pkg", false)

    fun setLastPatchConfirmed(context: Context, pkg: String, confirmed: Boolean) {
        prefs(context).edit().putBoolean("confirmed.$pkg", confirmed).apply()
    }

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}

/** The patched APKs waiting to be installed; survives process death (stored in SharedPreferences). */
data class Pending(
    val packageName: String,
    val outputs: List<File>,
    val signerConfirmed: Boolean,
    /** Keep the APKs after a successful install ([PatchJob.keepInstalledApks]). */
    val keepApks: Boolean = false,
) {
    /** Whether Android installed these APKs without the manager hearing of it (see [ReadyApks.wereInstalled]). */
    @Suppress("DEPRECATION")
    fun wereInstalled(context: Context): Boolean = try {
        val info = context.packageManager.getPackageInfo(packageName, 0)
        ReadyApks.wereInstalled(outputs, info.applicationInfo?.sourceDir?.let(::File), info.lastUpdateTime)
    } catch (e: PackageManager.NameNotFoundException) {
        false
    }

    companion object {
        private const val PREFS = "pending"

        fun save(context: Context, result: PatchResult) {
            // commit (called off the main thread): once the run ends in the background the process
            // may be killed, and the "tap to install" notification needs this record.
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString("package", result.packageName)
                .putString("outputs", ReadyApks.describe(result.outputs))
                .putString("keySha256", result.keySha256)
                .putBoolean("signerConfirmed", result.signerConfirmed)
                .putBoolean("keepApks", result.keepApks)
                .commit()
        }

        /** Null when nothing waits, or when it can't be installed any more (see [ReadyApks]). */
        fun load(context: Context): Pending? {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val pkg = prefs.getString("package", null) ?: return null
            val files = ReadyApks.unchanged(prefs.getString("outputs", null)) ?: return null
            if (!ReadyApks.sameKey(prefs.getString("keySha256", null), PatchJob.existingKeySha(Workspace(context)))) return null
            return Pending(pkg, files, prefs.getBoolean("signerConfirmed", false), prefs.getBoolean("keepApks", false))
        }

        fun clear(context: Context) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().commit()
        }
    }
}

object LoaderInfo {
    @Volatile private var cached: Pair<Long, LoaderBuild?>? = null

    /** The loader APK in the assets, or null if it is missing or unreadable (cached until the manager is updated). */
    fun bundled(context: Context): LoaderBuild? {
        @Suppress("DEPRECATION")
        val stamp = context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime
        cached?.let { (s, build) -> if (s == stamp) return build }
        val tmp = File(context.cacheDir, "bundled-loader-${System.nanoTime()}.apk")
        val build = try {
            context.assets.open(Fushicho.LOADER_ASSET).use { input -> tmp.outputStream().use { input.copyTo(it) } }
            DiscordInfo.archiveVersion(context.packageManager, tmp)?.let {
                LoaderBuild(it, ApkZip.entryId(File(context.applicationInfo.sourceDir), "assets/${Fushicho.LOADER_ASSET}"))
            }
        } catch (e: Exception) {
            null
        } finally {
            tmp.delete()
        }
        cached = stamp to build
        return build
    }
}
