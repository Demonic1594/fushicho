// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.app.Activity
import android.app.AlertDialog
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.graphics.Typeface
import android.util.TypedValue
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import dev.fushicho.manager.core.Fushicho
import dev.fushicho.manager.core.InstallLogFormat
import dev.fushicho.manager.core.InstallLogStore
import dev.fushicho.manager.core.LogEntry
import dev.fushicho.manager.core.ShareText
import java.util.concurrent.Executors

/** Background work of the screens other than the patch run (file reads, folder access, exports). */
object Io {
    val executor = Executors.newSingleThreadExecutor()
}

/** Dialogs shared by the home and settings screens: install logs, about, share and copy. */
object ManagerDialogs {

    fun installLogs(activity: Activity) {
        val app = activity.applicationContext
        Io.executor.execute {
            val entries = runCatching { RunRecorder.store(app).list() }.getOrDefault(emptyList())
            activity.runOnUiThread { if (!activity.isFinishing) showInstallLogList(activity, entries) }
        }
    }

    private fun showInstallLogList(activity: Activity, entries: List<LogEntry>) {
        val builder = AlertDialog.Builder(activity).setTitle("Install logs")
            .setPositiveButton(android.R.string.ok, null)
        if (entries.isEmpty()) {
            builder.setMessage("No install logs yet. Each patch and install attempt saves one (the newest ${InstallLogStore.KEEP} are kept).")
        } else {
            val labels = entries.map { e ->
                val time = e.started ?: InstallLogFormat.timestamp(e.id)
                "${time.substringBeforeLast(' ')}\n${e.outcome?.label ?: "Unknown"}"
            }.toTypedArray()
            builder.setItems(labels) { _, which -> openInstallLog(activity, entries[which]) }
            builder.setNeutralButton("Delete all") { _, _ ->
                AlertDialog.Builder(activity).setTitle("Delete install logs")
                    .setMessage("Delete all ${entries.size} saved install log(s)?")
                    .setPositiveButton("Delete") { _, _ ->
                        val app = activity.applicationContext
                        Io.executor.execute {
                            val n = runCatching { RunRecorder.store(app).deleteAll() }.getOrDefault(0)
                            activity.runOnUiThread { Toast.makeText(app, "Deleted $n log(s)", Toast.LENGTH_SHORT).show() }
                        }
                    }
                    .setNegativeButton(android.R.string.cancel, null)
                    .show()
            }
        }
        builder.show()
    }

    private fun openInstallLog(activity: Activity, entry: LogEntry) {
        val app = activity.applicationContext
        Io.executor.execute {
            val text = runCatching { RunRecorder.store(app).read(entry.id) }.getOrNull() ?: "This log can't be read."
            activity.runOnUiThread { if (!activity.isFinishing) showInstallLog(activity, entry, text) }
        }
    }

    private fun showInstallLog(activity: Activity, entry: LogEntry, text: String) {
        val view = TextView(activity).apply {
            typeface = Typeface.MONOSPACE
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTextIsSelectable(true)
            val pad = (16 * resources.displayMetrics.density).toInt()
            setPadding(pad, pad / 2, pad, pad / 2)
            this.text = text
        }
        val title = "Log ${entry.started?.substringBeforeLast(' ') ?: entry.id.toString()}"
        AlertDialog.Builder(activity).setTitle(title)
            .setView(ScrollView(activity).apply { addView(view) })
            .setPositiveButton("Share") { _, _ -> shareText(activity, title, text) }
            .setNeutralButton("Copy") { _, _ -> copyText(activity, "Fushicho install log", text) }
            .setNegativeButton("Close", null)
            .show()
    }

    /** Shares as plain text; capped so the Intent stays well under Android's binder size limit. */
    fun shareText(activity: Activity, subject: String, text: String) {
        val send = Intent(Intent.ACTION_SEND)
            .setType("text/plain")
            .putExtra(Intent.EXTRA_SUBJECT, "Fushicho Manager: $subject")
            .putExtra(Intent.EXTRA_TEXT, ShareText.cap(text))
        try {
            activity.startActivity(Intent.createChooser(send, "Share install log"))
        } catch (e: Exception) {
            Toast.makeText(activity, "Could not share: ${e.message}", Toast.LENGTH_LONG).show()
        }
    }

    fun copyText(activity: Activity, label: String, text: String) {
        val clipboard = activity.getSystemService(ClipboardManager::class.java)
        if (clipboard == null) {
            Toast.makeText(activity, "Clipboard unavailable", Toast.LENGTH_SHORT).show()
            return
        }
        clipboard.setPrimaryClip(ClipData.newPlainText(label, ShareText.cap(text)))
        Toast.makeText(activity, "Copied", Toast.LENGTH_SHORT).show()
    }

    fun about(activity: Activity) {
        val license = runCatching { activity.assets.open(Fushicho.LICENSE_ASSET).bufferedReader().use { it.readText() } }
            .getOrDefault("GNU General Public License v3.0: https://www.gnu.org/licenses/gpl-3.0.txt")
        val text = TextView(activity).apply {
            val pad = (20 * resources.displayMetrics.density).toInt()
            setPadding(pad, pad / 2, pad, pad / 2)
            setTextIsSelectable(true)
            this.text = "Fushicho Manager ${appVersion(activity)}\n\n" +
                "Free software under the GNU General Public License v3.0 or later. It includes LSPatch " +
                "(github.com/JingMatrix/LSPatch, GPL-3.0). There is NO WARRANTY, to the extent permitted by law.\n\n" +
                "Source code: https://github.com/Demonic1594/fushicho\n\n" +
                "Some screens follow ideas from Aliucord Manager (github.com/Aliucord/Manager, OSL-3.0); " +
                "no code was copied.\n\n" +
                "Fushicho is not affiliated with Discord. Client mods break Discord's Terms of Service; " +
                "accounts can be banned. Use at your own risk.\n\n" + license
        }
        AlertDialog.Builder(activity).setTitle("About").setView(ScrollView(activity).apply { addView(text) })
            .setPositiveButton(android.R.string.ok, null).show()
    }

    fun appVersion(activity: Activity): String = runCatching {
        @Suppress("DEPRECATION")
        activity.packageManager.getPackageInfo(activity.packageName, 0).versionName
    }.getOrNull().orEmpty()
}
