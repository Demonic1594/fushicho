// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager.core

import java.text.DateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/** The colour family of a badge or banner. */
enum class Tone { NEUTRAL, PRIMARY, SUCCESS, WARNING, ERROR }

/** How the Logs screen lists a saved install log. Pure. */
object LogList {
    /** "15 Dec 2026, 14:03" in the phone's language (the log's id is its start time). */
    fun title(startMillis: Long, locale: Locale = Locale.getDefault(), zone: TimeZone = TimeZone.getDefault()): String =
        DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, locale).apply { timeZone = zone }.format(Date(startMillis))

    /**
     * How long the run took: from its start to the last write of its log. Null when the clock
     * makes no sense (a log written before it started) or the run took more than a day.
     */
    fun duration(startMillis: Long, lastWriteMillis: Long): String? {
        val d = lastWriteMillis - startMillis
        return if (d < 0 || d > 24L * 60 * 60 * 1000) null else Durations.format(d)
    }

    /**
     * Whether the newest run was cut off: its log still says "running", but no patched Discord waits
     * and this process ran nothing ([ranHere]; a run that ends here writes its log a moment later).
     * Android closed the manager, or the phone was turned off. Said for a day.
     */
    fun wasCutOff(newest: LogEntry?, ranHere: Boolean, hasPending: Boolean, now: Long): Boolean =
        newest != null && newest.outcome == RunOutcome.RUNNING && !ranHere && !hasPending && now - newest.id in 0..24L * 60 * 60 * 1000

    fun tone(outcome: RunOutcome?): Tone = when (outcome) {
        RunOutcome.INSTALLED -> Tone.SUCCESS
        RunOutcome.FAILED -> Tone.ERROR
        RunOutcome.PATCHED -> Tone.PRIMARY
        RunOutcome.RUNNING -> Tone.WARNING
        RunOutcome.CANCELLED, null -> Tone.NEUTRAL
    }

    /** The short badge text: "Installed", "Failed", "Interrupted" ... */
    fun badge(outcome: RunOutcome?): String = when (outcome) {
        RunOutcome.INSTALLED -> "Installed"
        RunOutcome.FAILED -> "Failed"
        RunOutcome.PATCHED -> "Not installed"
        RunOutcome.RUNNING -> "Interrupted"
        RunOutcome.CANCELLED -> "Cancelled"
        null -> "Unknown"
    }

    /** "Installed · 1 min 05 s". */
    fun subtitle(outcome: RunOutcome?, duration: String?): String =
        listOfNotNull(badge(outcome), duration).joinToString(" · ")
}
