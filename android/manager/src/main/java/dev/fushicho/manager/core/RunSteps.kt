// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.util.Locale

/** The three phases a patch-and-install run is shown in. */
enum class StepGroup(val title: String) {
    PREPARE("Prepare"),
    PATCH("Patch"),
    INSTALL("Install"),
}

enum class StepState(val symbol: String) {
    PENDING("○"),
    RUNNING("▶"),
    SUCCESS("✓"),
    ERROR("✗"),
    SKIPPED("–");

    val isFinished: Boolean get() = this == SUCCESS || this == ERROR || this == SKIPPED
}

/** Every step a run can have. The label is the default; a run may rename a step (e.g. "Patch 4 APK files"). */
enum class StepId(val group: StepGroup, val label: String) {
    CHECK_DISCORD(StepGroup.PREPARE, "Check the installed Discord"),
    COLLECT_FILES(StepGroup.PREPARE, "Collect Discord's APK files"),
    READ_FILES(StepGroup.PREPARE, "Read the selected files"),
    CHECK_SPACE(StepGroup.PREPARE, "Check free storage"),
    RECOVER_ORIGINALS(StepGroup.PREPARE, "Recover the original APKs"),
    CHECK_FILES(StepGroup.PREPARE, "Check the files are Discord's"),
    ADD_LOADER(StepGroup.PATCH, "Add the Fushicho loader"),
    PATCH_APKS(StepGroup.PATCH, "Patch the APK files"),
    UNINSTALL_OLD(StepGroup.INSTALL, "Uninstall the old Discord"),
    INSTALL(StepGroup.INSTALL, "Install patched Discord"),
}

/** One step as shown on screen and written to the install log. */
data class StepRow(
    val id: StepId,
    val label: String,
    val state: StepState,
    /** Elapsed time ("0.4 s"), for running and finished steps; null while pending or for skips. */
    val time: String?,
    /** A failure reason, why a step was skipped, or what a running step is doing now. */
    val note: String?,
    /** [time] in milliseconds (for group totals on screen); null when [time] is. */
    val millis: Long? = null,
)

/** The steps of each kind of run, in the order they are shown. */
object RunPlans {
    /** "Install Fushicho" / "Update loader" from the Discord on this phone. */
    val fromInstalled = listOf(
        StepId.CHECK_DISCORD, StepId.COLLECT_FILES, StepId.CHECK_SPACE, StepId.RECOVER_ORIGINALS, StepId.CHECK_FILES,
        StepId.ADD_LOADER, StepId.PATCH_APKS, StepId.UNINSTALL_OLD, StepId.INSTALL,
    )

    /** "Use APK files": the installed Discord only matters once the package of the files is known. */
    val fromFiles = listOf(
        StepId.READ_FILES, StepId.CHECK_SPACE, StepId.RECOVER_ORIGINALS, StepId.CHECK_FILES, StepId.CHECK_DISCORD,
        StepId.ADD_LOADER, StepId.PATCH_APKS, StepId.UNINSTALL_OLD, StepId.INSTALL,
    )

    /** Installing APKs an earlier run (maybe an earlier process) already patched. */
    val installOnly = listOf(StepId.UNINSTALL_OLD, StepId.INSTALL)
}

/**
 * State of one run's steps. Thread-safe: the patch thread and the main thread both report into it.
 * [clock] returns milliseconds (injectable for tests).
 */
class RunSteps(order: List<StepId>, private val clock: () -> Long = System::currentTimeMillis) {
    private class Entry(val id: StepId) {
        var label = id.label
        var state = StepState.PENDING
        var startedAt = 0L
        var endedAt = 0L
        var note: String? = null
    }

    private val entries: List<Entry>

    init {
        require(order.isNotEmpty() && order.toSet().size == order.size) { "Steps must be unique and not empty" }
        entries = order.map(::Entry)
    }

    val ids: List<StepId> get() = entries.map { it.id }

    @Synchronized fun has(id: StepId) = entries.any { it.id == id }

    private fun entry(id: StepId): Entry? = entries.firstOrNull { it.id == id }

    /** Starts [id]. A step that is already finished is left alone (a late duplicate report). */
    @Synchronized fun start(id: StepId, note: String? = null) {
        val e = entry(id) ?: return
        if (e.state.isFinished) return
        if (e.state != StepState.RUNNING) e.startedAt = clock()
        e.state = StepState.RUNNING
        e.note = note
    }

    /** What a running step is doing now (shown next to it). */
    @Synchronized fun note(id: StepId, note: String?) {
        val e = entry(id) ?: return
        if (e.state == StepState.RUNNING) e.note = note
    }

    @Synchronized fun rename(id: StepId, label: String) {
        entry(id)?.label = label
    }

    /** Marks [id] done. A step that never started counts as starting and ending now. */
    @Synchronized fun succeed(id: StepId, note: String? = null) = finish(id, StepState.SUCCESS, note)

    @Synchronized fun fail(id: StepId, reason: String) = finish(id, StepState.ERROR, reason)

    @Synchronized fun skip(id: StepId, reason: String? = null) {
        val e = entry(id) ?: return
        if (e.state.isFinished) return
        e.state = StepState.SKIPPED
        e.note = reason
    }

    /** Fails whichever step is running (a run ends with an error part-way through). */
    @Synchronized fun failRunning(reason: String): StepId? {
        val running = entries.firstOrNull { it.state == StepState.RUNNING } ?: return null
        finish(running.id, StepState.ERROR, reason)
        return running.id
    }

    /** Skips every step of [group] that hasn't run. */
    @Synchronized fun skipRest(group: StepGroup, reason: String? = null) {
        entries.filter { it.id.group == group && it.state == StepState.PENDING }.forEach { it.state = StepState.SKIPPED; it.note = reason }
    }

    @Synchronized fun state(id: StepId): StepState? = entry(id)?.state

    @Synchronized fun hasError(): Boolean = entries.any { it.state == StepState.ERROR }

    @Synchronized fun isRunning(): Boolean = entries.any { it.state == StepState.RUNNING }

    private fun finish(id: StepId, state: StepState, note: String?) {
        val e = entry(id) ?: return
        if (e.state.isFinished) return
        val now = clock()
        if (e.state != StepState.RUNNING) e.startedAt = now
        e.endedAt = now
        e.state = state
        e.note = note
    }

    @Synchronized fun rows(): List<StepRow> {
        val now = clock()
        return entries.map { e ->
            val millis = when (e.state) {
                StepState.RUNNING -> now - e.startedAt
                StepState.SUCCESS, StepState.ERROR -> e.endedAt - e.startedAt
                else -> null
            }
            StepRow(e.id, e.label, e.state, millis?.let(Durations::format), e.note, millis?.coerceAtLeast(0))
        }
    }

    /** Plain-text table, for the install log. */
    fun render(): String = StepText.render(rows())
}

object StepText {
    /** Groups with a heading each, one line per step, notes indented below. */
    fun render(rows: List<StepRow>): String = buildString {
        var group: StepGroup? = null
        for (row in rows) {
            if (row.id.group != group) {
                group = row.id.group
                if (isNotEmpty()) append('\n')
                append(group.title).append('\n')
            }
            append("  ").append(row.state.symbol).append(' ').append(row.label)
            if (row.time != null) append("  (").append(row.time).append(')')
            if (row.state == StepState.SKIPPED) append("  skipped")
            append('\n')
            row.note?.takeIf { it.isNotBlank() }?.let { append("      ").append(it.replace("\n", "\n      ")).append('\n') }
        }
    }.trimEnd()
}

object Durations {
    /** 0.4 s, 12 s, 2 min 05 s; negative clock jumps count as 0. */
    fun format(millis: Long): String {
        val ms = millis.coerceAtLeast(0)
        return when {
            ms < 10_000 -> String.format(Locale.ROOT, "%.1f s", ms / 1000.0)
            ms < 60_000 -> "${ms / 1000} s"
            else -> String.format(Locale.ROOT, "%d min %02d s", ms / 60_000, (ms / 1000) % 60)
        }
    }
}
