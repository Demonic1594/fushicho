// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.os.Bundle
import android.widget.HorizontalScrollView
import android.widget.LinearLayout
import android.widget.TextView
import dev.fushicho.manager.core.InstallLogFormat
import dev.fushicho.manager.core.LogList
import dev.fushicho.manager.ui.Icon
import dev.fushicho.manager.ui.Radius
import dev.fushicho.manager.ui.ScreenActivity
import dev.fushicho.manager.ui.Space
import dev.fushicho.manager.ui.TopAction
import dev.fushicho.manager.ui.Type

/** One saved install log: its outcome and duration, the text in monospace, and copy and share. Not exported. */
class LogViewerActivity : ScreenActivity() {
    private lateinit var head: LinearLayout
    private lateinit var body: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val id = intent.getLongExtra(EXTRA_ID, -1)
        val column = setScreen(if (id > 0) LogList.title(id) else "Install log", back = true)
        head = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        ui.add(column, head)
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = ui.shape(ui.c.surfaceVariant, Radius.MEDIUM)
            setPadding(dp(Space.M), dp(Space.M), dp(Space.M), dp(Space.M))
        }
        body = ui.text("Reading…", Type.MONO, ui.c.onSurface).apply { setTextIsSelectable(true) }
        // Long lines (stack traces) scroll sideways instead of wrapping into an unreadable column.
        val wide = HorizontalScrollView(this).apply {
            isHorizontalScrollBarEnabled = true
            addView(body)
        }
        box.addView(wide)
        ui.add(column, box, top = Space.M)
        if (id > 0) load(id) else body.text = "This log can't be read."
    }

    private fun load(id: Long) {
        val app = applicationContext
        Io.executor.execute {
            val store = RunRecorder.store(app)
            val content = runCatching { store.read(id) }.getOrNull()
            val modified = store.fileFor(id).lastModified()
            onUi {
                body.text = content ?: "This log can't be read (it may have been deleted)."
                if (content != null) {
                    val (outcome, _) = InstallLogFormat.parseHeader(content.take(1024))
                    val duration = LogList.duration(id, modified)
                    ui.buttons(head, ui.chip(LogList.badge(outcome), LogList.tone(outcome)),
                        duration?.let { ui.chip(it, icon = Icon.CLOCK) }, top = 0)
                    setActions(listOf(
                        TopAction(Icon.COPY, "Copy log") { ManagerDialogs.copyText(this, "Fushicho install log", content) },
                        TopAction(Icon.SHARE, "Share log") { ManagerDialogs.shareText(this, "Install log ${LogList.title(id)}", content) },
                    ))
                }
            }
        }
    }

    companion object {
        /** Long: the log's id ([dev.fushicho.manager.core.InstallLogStore]); only the manager's own screens send it. */
        const val EXTRA_ID = "dev.fushicho.manager.LOG_ID"
    }
}
