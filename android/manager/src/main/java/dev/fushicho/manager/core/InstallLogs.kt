// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.io.File
import java.io.IOException
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/** How a run ended (so far). The label is what the log list shows. */
enum class RunOutcome(val label: String) {
    RUNNING("Running or interrupted"),
    PATCHED("Patched, not installed yet"),
    INSTALLED("Installed"),
    FAILED("Failed"),
    CANCELLED("Cancelled");

    companion object {
        fun fromLabel(label: String?): RunOutcome? = entries.firstOrNull { it.label == label?.trim() }
    }
}

/** Facts about the phone and the manager, collected by the Android side for the log header. */
data class LogEnvironment(
    val managerVersion: String,
    val loaderVersion: String,
    val discord: String,
    val device: String,
    val android: String,
    val soc: String?,
    val abis: String,
    val freeStorage: String,
    val options: String,
    val source: String,
)

/**
 * The text of one install log. Layout:
 *
 * ```
 * Fushicho Manager install log
 * Started: 2026-12-15 14:03:07 +0100
 * Outcome: Installed
 *
 * == Environment ==
 * ...
 * == Steps ==
 * == Error ==        (only on failure)
 * == Log ==
 * == Install ==      (rewritten by the install half, possibly in a later process)
 * ```
 */
object InstallLogFormat {
    const val TITLE = "Fushicho Manager install log"
    private const val OUTCOME = "Outcome: "
    private const val STARTED = "Started: "
    const val INSTALL_MARKER = "== Install =="

    fun timestamp(millis: Long, zone: TimeZone = TimeZone.getDefault()): String =
        SimpleDateFormat("yyyy-MM-dd HH:mm:ss Z", Locale.ROOT).apply { timeZone = zone }.format(Date(millis))

    fun environment(env: LogEnvironment): String = buildString {
        append("Manager: ").append(env.managerVersion).append('\n')
        append("Bundled loader: ").append(env.loaderVersion).append('\n')
        append("Discord: ").append(env.discord).append('\n')
        append("Device: ").append(env.device).append('\n')
        append("Android: ").append(env.android).append('\n')
        append("SoC: ").append(env.soc ?: "unavailable (Android 12+ only)").append('\n')
        append("ABIs: ").append(env.abis).append('\n')
        append("Free storage: ").append(env.freeStorage).append('\n')
        append("Source: ").append(env.source).append('\n')
        append("Options: ").append(env.options)
    }

    /** The first half of a log: everything up to the end of patching. */
    fun patchLog(
        startedAt: Long,
        outcome: RunOutcome,
        env: LogEnvironment,
        steps: String,
        lines: List<String>,
        stackTrace: String?,
        zone: TimeZone = TimeZone.getDefault(),
    ): String = buildString {
        append(TITLE).append('\n')
        append(STARTED).append(timestamp(startedAt, zone)).append('\n')
        append(OUTCOME).append(outcome.label).append("\n\n")
        append("== Environment ==\n").append(environment(env)).append("\n\n")
        append("== Steps ==\n").append(steps.ifBlank { "(none)" }).append("\n\n")
        if (!stackTrace.isNullOrBlank()) append("== Error ==\n").append(stackTrace.trimEnd()).append("\n\n")
        append("== Log ==\n").append(lines.joinToString("\n").ifEmpty { "(empty)" }).append('\n')
    }

    /**
     * [existing] with its outcome replaced and its install section (if any) replaced by a new one.
     * Used for the install half, which may run in a later process than the patch half.
     */
    fun withInstallSection(existing: String, outcome: RunOutcome, section: String): String {
        val head = existing.substringBefore("\n$INSTALL_MARKER\n", existing).trimEnd()
        val updated = setOutcome(head, outcome)
        return "$updated\n\n$INSTALL_MARKER\n${section.trimEnd()}\n"
    }

    fun setOutcome(text: String, outcome: RunOutcome): String {
        val lines = text.split('\n').toMutableList()
        val i = lines.indexOfFirst { it.startsWith(OUTCOME) }
        if (i in 0..HEADER_LINES) lines[i] = OUTCOME + outcome.label else lines.add(1, OUTCOME + outcome.label)
        return lines.joinToString("\n")
    }

    /** Reads the outcome and start time from the first lines of a log. */
    fun parseHeader(head: String): Pair<RunOutcome?, String?> {
        val lines = head.split('\n').take(HEADER_LINES + 1)
        val outcome = lines.firstOrNull { it.startsWith(OUTCOME) }?.removePrefix(OUTCOME)?.let(RunOutcome::fromLabel)
        val started = lines.firstOrNull { it.startsWith(STARTED) }?.removePrefix(STARTED)
        return outcome to started
    }

    private const val HEADER_LINES = 4
}

/** A saved log as listed on the "Install logs" screen. */
data class LogEntry(val id: Long, val file: File, val outcome: RunOutcome?, val started: String?)

/**
 * Install logs as files `install-<startMillis>.log` in one directory (no-backup storage on the
 * phone). Writes are atomic (temp file + rename) so a killed process never leaves half a log.
 */
class InstallLogStore(val dir: File, private val keep: Int = KEEP) {
    init {
        require(keep > 0)
    }

    fun fileFor(id: Long): File = File(dir, "$PREFIX$id$SUFFIX")

    fun write(id: Long, text: String) {
        dir.mkdirs()
        val dest = fileFor(id)
        val tmp = File(dir, dest.name + ".tmp")
        tmp.writeText(text)
        if (!tmp.renameTo(dest)) {
            dest.delete()
            if (!tmp.renameTo(dest)) {
                tmp.delete()
                throw IOException("Can't write ${dest.name}")
            }
        }
    }

    fun read(id: Long): String? = fileFor(id).takeIf { it.isFile }?.readText()

    /** Newest first. Files that don't follow the naming scheme are ignored. */
    fun list(): List<LogEntry> {
        val files = dir.listFiles().orEmpty().mapNotNull { f -> idOf(f.name)?.let { it to f } }
        return files.sortedByDescending { it.first }.map { (id, f) ->
            val (outcome, started) = runCatching { InstallLogFormat.parseHeader(readHead(f)) }.getOrDefault(null to null)
            LogEntry(id, f, outcome, started)
        }
    }

    /** Deletes all but the newest [keep] logs (and stray temp files). Returns how many were deleted. */
    fun prune(): Int {
        dir.listFiles().orEmpty().filter { it.name.endsWith(".tmp") }.forEach { it.delete() }
        val old = dir.listFiles().orEmpty().mapNotNull { f -> idOf(f.name)?.let { it to f } }
            .sortedByDescending { it.first }.drop(keep)
        old.forEach { it.second.delete() }
        return old.size
    }

    fun deleteAll(): Int {
        val all = dir.listFiles().orEmpty().filter { idOf(it.name) != null || it.name.endsWith(".tmp") }
        all.forEach { it.delete() }
        return all.count { idOf(it.name) != null }
    }

    private fun readHead(f: File): String = f.bufferedReader().use { r ->
        val buf = CharArray(1024)
        val n = r.read(buf)
        if (n <= 0) "" else String(buf, 0, n)
    }

    companion object {
        const val KEEP = 20
        private const val PREFIX = "install-"
        private const val SUFFIX = ".log"

        fun idOf(name: String): Long? =
            if (name.startsWith(PREFIX) && name.endsWith(SUFFIX)) name.removePrefix(PREFIX).removeSuffix(SUFFIX).toLongOrNull()?.takeIf { it > 0 }
            else null

        /** A unique id at or after [now] that no existing log uses. */
        fun newId(now: Long, taken: (Long) -> Boolean): Long {
            var id = now.coerceAtLeast(1)
            while (taken(id)) id++
            return id
        }
    }
}

/**
 * Which log belongs to which half of a run, kept across processes ([read] gives 0 for an unknown
 * key). The result of an install belongs to the run that started that install; another run may
 * have begun since.
 */
class RunLogIds(private val read: (String) -> Long, private val write: (String, Long) -> Unit) {
    /** A run with the log [id] began. */
    fun started(id: Long) = write(NEWEST, id)

    /** The run with the log [id] starts installing. */
    fun installing(id: Long) = write(INSTALL, id)

    /** The log an install or uninstall result goes to, or 0. */
    fun ofLastInstall(): Long = read(INSTALL).takeIf { it > 0 } ?: read(NEWEST)

    private companion object {
        const val NEWEST = "id"
        const val INSTALL = "installId"
    }
}

object ShareText {
    /**
     * Intent extras travel through a binder transaction (about 1 MB for the whole process, and a
     * String takes two bytes per char), so a shared log is capped. The start (environment, steps,
     * error) and the end of the log are kept; the middle is cut on line boundaries.
     */
    const val MAX_CHARS = 100_000

    fun cap(text: String, max: Int = MAX_CHARS): String {
        require(max >= 200)
        if (text.length <= max) return text
        val marker = "\n[… %d characters cut to fit in a share …]\n"
        val budget = max - marker.length - 12
        val headLen = budget * 2 / 5
        val tailLen = budget - headLen
        var head = text.substring(0, headLen)
        head = head.substring(0, (head.lastIndexOf('\n').takeIf { it > headLen / 2 } ?: headLen))
        var tail = text.substring(text.length - tailLen)
        tail = tail.substring((tail.indexOf('\n').takeIf { it in 0 until tailLen / 2 }?.plus(1)) ?: 0)
        val cut = text.length - head.length - tail.length
        return head + String.format(Locale.ROOT, marker, cut) + tail
    }
}
