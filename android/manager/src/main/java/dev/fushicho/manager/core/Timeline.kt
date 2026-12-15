// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

/** One group of a run's steps as the home screen's timeline shows it. */
data class TimelineGroup(
    val group: StepGroup,
    /** The group's state, from its steps ([Timeline.groupState]). */
    val state: StepState,
    val rows: List<StepRow>,
    /** "2 of 3 done", "Failed", "Skipped" ... (next to the group's title). */
    val summary: String,
    /** Time of the group's steps so far ("12 s"), or null before any step ran. */
    val time: String?,
)

/** How the run's steps are shown on the home screen (grouped, with spoken descriptions). Pure. */
object Timeline {

    /**
     * The state of a group of steps: an error wins; then running; all pending is pending; all
     * skipped is skipped; all finished is success; otherwise (some done, others waiting) running.
     */
    fun groupState(states: List<StepState>): StepState = when {
        states.isEmpty() -> StepState.PENDING
        states.any { it == StepState.ERROR } -> StepState.ERROR
        states.any { it == StepState.RUNNING } -> StepState.RUNNING
        states.all { it == StepState.PENDING } -> StepState.PENDING
        states.all { it == StepState.SKIPPED } -> StepState.SKIPPED
        states.all { it.isFinished } -> StepState.SUCCESS
        else -> StepState.RUNNING
    }

    /** [rows] grouped in their order (Prepare, Patch, Install), each with its state, summary and time. */
    fun groups(rows: List<StepRow>): List<TimelineGroup> {
        val out = ArrayList<TimelineGroup>()
        for (row in rows) {
            if (out.lastOrNull()?.group == row.id.group) continue
            val members = rows.filter { it.id.group == row.id.group }
            val state = groupState(members.map { it.state })
            val ms = members.mapNotNull { it.millis }
            out += TimelineGroup(row.id.group, state, members, summary(members, state), if (ms.isEmpty()) null else Durations.format(ms.sum()))
        }
        return out
    }

    private fun summary(rows: List<StepRow>, state: StepState): String {
        val done = rows.count { it.state == StepState.SUCCESS }
        val counted = rows.count { it.state != StepState.SKIPPED }
        return when (state) {
            StepState.ERROR -> "Failed"
            StepState.SKIPPED -> "Skipped"
            StepState.PENDING -> "Waiting"
            StepState.SUCCESS -> "Done"
            StepState.RUNNING -> "$done of $counted done"
        }
    }

    /** A short word for a step's state, read out by screen readers. */
    fun stateWord(state: StepState): String = when (state) {
        StepState.PENDING -> "waiting"
        StepState.RUNNING -> "in progress"
        StepState.SUCCESS -> "done"
        StepState.ERROR -> "failed"
        StepState.SKIPPED -> "skipped"
    }

    /** What a screen reader says for one step: "Patch the APK files, in progress, 12 s. Writing APK 1 of 4". */
    fun spoken(row: StepRow): String = buildString {
        append(row.label).append(", ").append(stateWord(row.state))
        row.time?.let { append(", ").append(it) }
        row.note?.takeIf { it.isNotBlank() }?.let { append(". ").append(it.trim()) }
    }

    /** What a screen reader says for a group's heading: "Patch: 1 of 2 done, 40 s". */
    fun spoken(group: TimelineGroup): String =
        "${group.group.title}: ${group.summary}" + (group.time?.let { ", $it" } ?: "")

    /**
     * The step whose progress bar shows the run's percentage: the running patch step. Other steps
     * report no percentage, so they show none.
     */
    fun showsPercent(row: StepRow): Boolean = row.id == StepId.PATCH_APKS && row.state == StepState.RUNNING
}
