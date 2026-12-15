// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.content.Intent
import android.os.Bundle
import android.widget.LinearLayout
import dev.fushicho.manager.core.InstallLogStore
import dev.fushicho.manager.core.LogEntry
import dev.fushicho.manager.core.LogList
import dev.fushicho.manager.core.RunOutcome
import dev.fushicho.manager.core.Tone
import dev.fushicho.manager.ui.ButtonStyle
import dev.fushicho.manager.ui.CardTone
import dev.fushicho.manager.ui.Icon
import dev.fushicho.manager.ui.ScreenActivity
import dev.fushicho.manager.ui.Space
import dev.fushicho.manager.ui.Tab
import dev.fushicho.manager.ui.TopAction

/** The saved install logs (newest first) with date, outcome and duration; tap one to read or share it. */
class LogsActivity : ScreenActivity() {
    override val tab = Tab.LOGS
    private lateinit var list: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val column = setScreen("Install logs", back = false)
        ui.body(column, "Each patch and install attempt saves a log (the newest ${InstallLogStore.KEEP} are kept). " +
            "Share the newest one when you report a problem.", secondary = true, top = 0).setPadding(dp(Space.XS), 0, dp(Space.XS), 0)
        list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        ui.add(column, list, top = Space.L)
    }

    override fun onResume() {
        super.onResume()
        load()
    }

    private class Item(val entry: LogEntry, val duration: String?)

    private fun load() {
        val app = applicationContext
        Io.executor.execute {
            val items = runCatching { RunRecorder.store(app).list() }.getOrDefault(emptyList())
                .map { Item(it, LogList.duration(it.id, it.file.lastModified())) }
            onUi { render(items) }
        }
    }

    private fun render(items: List<Item>) {
        list.removeAllViews()
        setActions(if (items.isEmpty()) emptyList() else listOf(TopAction(Icon.DELETE, "Delete all logs") { confirmDeleteAll(items.size) }))
        if (items.isEmpty()) {
            val card = ui.card(list, CardTone.OUTLINED)
            ui.empty(card, Icon.LOGS, "No install logs yet",
                "Each patch and install attempt saves one here.",
                ui.button("Go to Home", ButtonStyle.TONAL, Icon.HOME) { openTab(Tab.HOME) })
            return
        }
        val card = ui.card(list, paddingDp = Space.XS)
        items.forEachIndexed { i, item ->
            if (i > 0) ui.divider(card, insetStartDp = 72)
            val outcome = item.entry.outcome
            val tone = LogList.tone(outcome)
            val cardTone = ui.toneCard(tone)
            val icon = when (outcome) {
                RunOutcome.INSTALLED -> Icon.CHECK
                RunOutcome.FAILED -> Icon.CROSS
                RunOutcome.RUNNING -> Icon.CLOCK
                RunOutcome.PATCHED -> Icon.DOWNLOAD
                RunOutcome.CANCELLED, null -> Icon.SKIP
            }
            val title = LogList.title(item.entry.id)
            val row = ui.row(card, null, title, LogList.subtitle(outcome, item.duration), ui.chevron()) { open(item.entry.id) }
            row.view.addView(ui.iconBadge(icon, if (tone == Tone.NEUTRAL) ui.c.surfaceVariant else ui.container(cardTone),
                ui.onContainer(cardTone)), 0, LinearLayout.LayoutParams(dp(40), dp(40)).apply { marginEnd = dp(Space.L) })
            row.view.contentDescription = "$title, ${LogList.subtitle(outcome, item.duration)}"
        }
    }

    private fun open(id: Long) {
        startActivity(Intent(this, LogViewerActivity::class.java).putExtra(LogViewerActivity.EXTRA_ID, id))
    }

    private fun confirmDeleteAll(count: Int) {
        confirm("Delete install logs?", "Delete all $count saved install log(s)? This can't be undone.", ok = "Delete",
            danger = true, icon = Icon.DELETE) {
            val app = applicationContext
            Io.executor.execute {
                val n = runCatching { RunRecorder.store(app).deleteAll() }.getOrDefault(0)
                onUi {
                    toast("Deleted $n log(s)")
                    load()
                }
            }
        }
    }
}
