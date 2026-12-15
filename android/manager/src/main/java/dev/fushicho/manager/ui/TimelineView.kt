// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.ui

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import dev.fushicho.manager.core.RunSteps
import dev.fushicho.manager.core.StepGroup
import dev.fushicho.manager.core.StepId
import dev.fushicho.manager.core.StepRow
import dev.fushicho.manager.core.StepState
import dev.fushicho.manager.core.Timeline
import dev.fushicho.manager.core.TimelineGroup

/**
 * The run's steps as a timeline: a heading per group (Prepare, Patch, Install) with its state and
 * time, and under it each step with a state icon on a connecting line, its time, and its note
 * (the failure reason in red). Built once per run and updated in place, so state changes can
 * animate and the once-a-second refresh stays cheap.
 */
class TimelineView(private val ui: Design) {
    val view: LinearLayout = LinearLayout(ui.context).apply { orientation = LinearLayout.VERTICAL }

    private class StepHolder(
        val root: LinearLayout,
        val icon: ImageView,
        val line: View,
        val label: TextView,
        val time: TextView,
        val note: TextView,
        val bar: ProgressBar,
        var state: StepState? = null,
        var pulse: ObjectAnimator? = null,
    )

    private class GroupHolder(
        val header: LinearLayout,
        val icon: ImageView,
        val summary: TextView,
        val chevron: ImageView,
        val body: LinearLayout,
        var state: StepState? = null,
    )

    private var bound: RunSteps? = null
    private var ids: List<StepId> = emptyList()
    private val steps = HashMap<StepId, StepHolder>()
    private val groups = HashMap<StepGroup, GroupHolder>()
    private val collapsed = HashSet<StepGroup>()

    /** Shows [run] (null hides everything). [percent] is the run's progress (−1: none). */
    fun bind(run: RunSteps?, percent: Int) {
        if (run == null) {
            view.removeAllViews()
            bound = null
            view.visibility = View.GONE
            return
        }
        view.visibility = View.VISIBLE
        val rows = run.rows()
        if (run !== bound || rows.map { it.id } != ids) build(rows, run)
        for (g in Timeline.groups(rows)) updateGroup(g)
        for (row in rows) updateStep(row, percent)
    }

    private fun build(rows: List<StepRow>, run: RunSteps) {
        stopPulses()
        view.removeAllViews()
        steps.clear()
        groups.clear()
        collapsed.clear()
        bound = run
        ids = rows.map { it.id }
        for (g in Timeline.groups(rows)) {
            val holder = groupHeader(g)
            groups[g.group] = holder
            view.addView(holder.header)
            view.addView(holder.body)
            g.rows.forEachIndexed { i, row ->
                val h = stepRow(row, last = i == g.rows.lastIndex)
                steps[row.id] = h
                holder.body.addView(h.root)
            }
        }
    }

    private fun groupHeader(g: TimelineGroup): GroupHolder {
        val header = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            minimumHeight = ui.dp(48)
            setPadding(ui.dp(Space.XS), ui.dp(Space.XS), 0, ui.dp(Space.XS))
            background = ui.ripple(null, Radius.MEDIUM)
            isClickable = true
            isFocusable = true
        }
        val icon = ImageView(ui.context)
        header.addView(icon, LinearLayout.LayoutParams(ui.dp(28), ui.dp(28)))
        val title = ui.text(g.group.title, Type.TITLE_SMALL, ui.c.onSurface).apply { setPadding(ui.dp(Space.M), 0, 0, 0) }
        header.addView(title, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val summary = ui.text("", Type.CAPTION, ui.c.onSurfaceVariant).apply { setPadding(ui.dp(Space.S), 0, ui.dp(Space.XS), 0) }
        header.addView(summary)
        val chevron = ui.icon(Icon.CHEVRON_UP, ui.c.onSurfaceVariant, 20)
        header.addView(chevron, LinearLayout.LayoutParams(ui.dp(40), ui.dp(20)))
        chevron.scaleType = ImageView.ScaleType.CENTER_INSIDE
        val body = LinearLayout(ui.context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, 0, 0, ui.dp(Space.S))
        }
        val holder = GroupHolder(header, icon, summary, chevron, body)
        header.setOnClickListener {
            if (!collapsed.add(g.group)) collapsed.remove(g.group)
            applyCollapsed(g.group, holder)
        }
        return holder
    }

    private fun applyCollapsed(group: StepGroup, h: GroupHolder) {
        val shut = group in collapsed
        h.body.visibility = if (shut) View.GONE else View.VISIBLE
        h.chevron.setImageDrawable(IconDrawable(if (shut) Icon.CHEVRON_DOWN else Icon.CHEVRON_UP, ui.c.onSurfaceVariant, ui.dp(20)))
    }

    private fun stepRow(row: StepRow, last: Boolean): StepHolder {
        val root = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(ui.dp(Space.XS), 0, 0, 0)
            isFocusable = true
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_YES
        }
        val rail = LinearLayout(ui.context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
        }
        val icon = ImageView(ui.context)
        rail.addView(icon, LinearLayout.LayoutParams(ui.dp(28), ui.dp(28)))
        val line = View(ui.context).apply { setBackgroundColor(ui.c.outlineVariant) }
        rail.addView(line, LinearLayout.LayoutParams(ui.dp(2), 0, 1f).apply {
            topMargin = ui.dp(2)
            bottomMargin = ui.dp(2)
        })
        line.visibility = if (last) View.INVISIBLE else View.VISIBLE
        root.addView(rail, LinearLayout.LayoutParams(ui.dp(28), ViewGroup.LayoutParams.MATCH_PARENT))
        val texts = LinearLayout(ui.context).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(ui.dp(Space.M), ui.dp(4), 0, ui.dp(Space.M))
            importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS
        }
        val head = LinearLayout(ui.context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.TOP
        }
        val label = ui.text(row.label, Type.BODY_LARGE, ui.c.onSurface)
        head.addView(label, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val time = ui.text("", Type.CAPTION, ui.c.onSurfaceVariant).apply { setPadding(ui.dp(Space.S), ui.dp(2), 0, 0) }
        head.addView(time)
        texts.addView(head)
        val note = ui.text("", Type.BODY, ui.c.onSurfaceVariant).apply { setPadding(0, ui.dp(2), 0, 0) }
        texts.addView(note)
        val bar = ui.progress()
        texts.addView(bar, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            topMargin = ui.dp(Space.XS)
        })
        bar.visibility = View.GONE
        root.addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        return StepHolder(root, icon, line, label, time, note, bar)
    }

    private fun updateGroup(g: TimelineGroup) {
        val h = groups[g.group] ?: return
        h.summary.text = listOfNotNull(g.summary, g.time).joinToString(" · ")
        h.header.contentDescription = Timeline.spoken(g) + if (g.group in collapsed) ", collapsed" else ""
        if (h.state != g.state) {
            val first = h.state == null
            h.state = g.state
            setStateIcon(h.icon, g.state)
            if (!first) Motion.pop(h.icon)
            // A group that starts running opens by itself.
            if (g.state == StepState.RUNNING && collapsed.remove(g.group)) applyCollapsed(g.group, h)
        }
    }

    private fun updateStep(row: StepRow, percent: Int) {
        val h = steps[row.id] ?: return
        if (h.label.text != row.label) h.label.text = row.label
        h.time.text = row.time.orEmpty()
        h.time.visibility = if (row.time == null) View.GONE else View.VISIBLE
        val note = row.note?.trim().orEmpty().ifEmpty { if (row.state == StepState.SKIPPED) "Skipped" else "" }
        h.note.text = note
        h.note.visibility = if (note.isEmpty()) View.GONE else View.VISIBLE
        h.note.setTextColor(if (row.state == StepState.ERROR) ui.c.error else ui.c.onSurfaceVariant)
        h.label.setTextColor(if (row.state == StepState.PENDING || row.state == StepState.SKIPPED) ui.c.onSurfaceVariant else ui.c.onSurface)
        val showBar = Timeline.showsPercent(row) && percent >= 0
        h.bar.visibility = if (showBar) View.VISIBLE else View.GONE
        if (showBar) {
            h.bar.isIndeterminate = false
            h.bar.progress = percent
        }
        h.root.contentDescription = Timeline.spoken(row) + if (showBar) ", $percent percent" else ""
        if (h.state != row.state) {
            val first = h.state == null
            h.state = row.state
            setStateIcon(h.icon, row.state)
            h.pulse?.cancel()
            h.pulse = null
            h.icon.alpha = 1f
            if (!first) Motion.pop(h.icon)
            if (row.state == StepState.RUNNING && Motion.enabled()) {
                h.pulse = ObjectAnimator.ofFloat(h.icon, View.ALPHA, 1f, 0.45f).apply {
                    duration = 900
                    repeatMode = ValueAnimator.REVERSE
                    repeatCount = ValueAnimator.INFINITE
                    start()
                }
            }
            h.line.setBackgroundColor(if (row.state == StepState.SUCCESS) ui.alpha(ui.c.success, 0.6f) else ui.c.outlineVariant)
        }
    }

    private fun setStateIcon(view: ImageView, state: StepState) {
        val (icon, bg, fg) = when (state) {
            StepState.PENDING -> Triple(Icon.PENDING, 0, ui.c.outline)
            StepState.RUNNING -> Triple(Icon.CLOCK, ui.c.primaryContainer, ui.c.onPrimaryContainer)
            StepState.SUCCESS -> Triple(Icon.CHECK, ui.c.successContainer, ui.c.onSuccessContainer)
            StepState.ERROR -> Triple(Icon.CROSS, ui.c.errorContainer, ui.c.onErrorContainer)
            StepState.SKIPPED -> Triple(Icon.SKIP, ui.c.surfaceVariant, ui.c.onSurfaceVariant)
        }
        view.setImageDrawable(IconDrawable(icon, fg, ui.dp(18)))
        view.background = if (bg == 0) null else ui.circle(bg)
        val pad = ui.dp(5)
        view.setPadding(pad, pad, pad, pad)
        view.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    /** Call when the screen goes away. */
    fun stopPulses() {
        steps.values.forEach { it.pulse?.cancel(); it.pulse = null }
    }
}
