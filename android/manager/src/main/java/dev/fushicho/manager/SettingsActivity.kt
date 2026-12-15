// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.DocumentsContract
import android.view.View
import android.widget.TextView
import dev.fushicho.manager.core.ColorChoice
import dev.fushicho.manager.core.ExportNames
import dev.fushicho.manager.core.InstallerChoice
import dev.fushicho.manager.core.ManagerKeys
import dev.fushicho.manager.core.PatchChoiceKeys
import dev.fushicho.manager.core.ThemeChoice
import dev.fushicho.manager.core.Themes
import dev.fushicho.manager.core.WorkFiles
import dev.fushicho.manager.ui.ButtonStyle
import dev.fushicho.manager.ui.Design
import dev.fushicho.manager.ui.Icon
import dev.fushicho.manager.ui.ScreenActivity
import dev.fushicho.manager.ui.Space
import dev.fushicho.manager.ui.Tab
import java.io.File
import java.util.Calendar

/**
 * Settings: theme and colours, patched APKs, work files, installer, Play Protect hint, permissions,
 * logs, help and about.
 */
class SettingsActivity : ScreenActivity() {
    override val tab = Tab.SETTINGS
    private lateinit var exportRow: Design.Row
    private lateinit var deleteKeptRow: Design.Row
    private lateinit var workSummary: TextView
    private lateinit var installerSummary: TextView
    private lateinit var playProtectSummary: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val column = setScreen("Settings", back = false)

        ui.section(column, "Appearance")
        val look = ui.card(column, paddingDp = Space.XS)
        ui.row(look, Icon.THEME, "Theme", themeChoice().label, ui.chevron(), onClick = ::chooseTheme)
        if (Themes.dynamicColors(Build.VERSION.SDK_INT)) {
            ui.row(look, Icon.SETTINGS, "Colours", colorChoice().label, ui.chevron(), onClick = ::chooseColors)
        }

        ui.section(column, "Patched APKs")
        val apks = ui.card(column, paddingDp = Space.XS)
        ui.switchRow(apks, Icon.DOWNLOAD, "Keep patched APKs", "Keep the patched APK files after installing, to export or reinstall them.",
            settings.getBoolean(PatchChoiceKeys.KEEP_PATCHED_APKS, false)) { _, on ->
            settings.edit().putBoolean(PatchChoiceKeys.KEEP_PATCHED_APKS, on).apply()
        }
        exportRow = ui.row(apks, Icon.FOLDER, "Export patched APKs", "…", ui.chevron(), onClick = ::exportApks)
        deleteKeptRow = ui.row(apks, Icon.DELETE, "Delete kept APKs", null, iconColor = ui.c.error, onClick = ::deleteKept)
        deleteKeptRow.view.visibility = View.GONE
        workSummary = ui.row(apks, Icon.DELETE, "Clear work files and cache", "…", onClick = ::clearWorkFiles).subtitle

        ui.section(column, "Installing")
        val inst = ui.card(column, paddingDp = Space.XS)
        installerSummary = ui.row(inst, Icon.TERMINAL, "Installer", "…", ui.chevron(), onClick = ::chooseInstaller).subtitle
        playProtectSummary = ui.row(inst, Icon.SHIELD, "Show the Play Protect hint again", "…") {
            settings.edit().putBoolean(ManagerKeys.PLAY_PROTECT_DISMISSED, false).apply()
            toast("The hint is shown again before the next install.")
            render()
        }.subtitle
        ui.row(inst, Icon.BELL, "Permissions", "Install apps, notifications, battery optimisation", ui.chevron()) {
            startActivity(Intent(this, PermissionsActivity::class.java))
        }

        ui.section(column, "Logs")
        val logs = ui.card(column, paddingDp = Space.XS)
        ui.row(logs, Icon.LOGS, "Install logs", "Every patch and install attempt, to share when reporting a problem", ui.chevron()) {
            openTab(Tab.LOGS)
        }
        ui.row(logs, Icon.SHARE, "Share a Fushicho log from Discord", "loader.log, core.log or a crash file (needs files access)",
            onClick = ::pickLogToShare)

        ui.section(column, "About")
        val about = ui.card(column, paddingDp = Space.XS)
        ui.row(about, Icon.HELP, "Help and troubleshooting", "Common problems and their fixes", ui.chevron()) {
            startActivity(Intent(this, HelpActivity::class.java))
        }
        ui.row(about, Icon.INFO, "About and license", "Fushicho Manager ${ManagerDialogs.appVersion(this)} · GPL-3.0-or-later") {
            ManagerDialogs.about(this, ui)
        }
    }

    override fun onResume() {
        super.onResume()
        render()
    }

    private fun render() {
        installerSummary.text = installerSummary()
        playProtectSummary.text = if (settings.getBoolean(ManagerKeys.PLAY_PROTECT_DISMISSED, false)) {
            "You chose \"Don't show again\". Tap to see it before the next install."
        } else {
            "Shown before installs (it is on)."
        }
        val app = applicationContext
        Io.executor.execute {
            val kept = keptApks(app)
            val keptBytes = kept.sumOf { it.length() }
            val keptPackage = PatchJob.keptPackage(app)
            val work = Workspace(app)
            val workBytes = if (State.busy) -1 else WorkFiles.size(listOf(work.root, app.cacheDir))
            onUi {
                exportRow.subtitle.text = if (kept.isEmpty()) {
                    "No patched APKs are kept right now. Turn on \"Keep patched APKs\" and patch again."
                } else {
                    "${kept.size} file(s) for ${keptPackage ?: "Discord"}, ${WorkFiles.human(keptBytes)}: save them to a folder you choose"
                }
                deleteKeptRow.view.visibility = if (kept.isEmpty()) View.GONE else View.VISIBLE
                deleteKeptRow.subtitle.text = "Frees ${WorkFiles.human(keptBytes)}"
                deleteKeptRow.subtitle.visibility = View.VISIBLE
                workSummary.text = if (workBytes < 0) "Not while the manager is working" else
                    "${WorkFiles.human(workBytes)}. The signing key, kept APKs and install logs stay."
            }
        }
    }

    // ------------------------------------------------------------ theme and colours

    private fun chooseTheme() {
        val choices = ThemeChoice.entries
        val current = choices.indexOf(themeChoice())
        dialog().title("Theme")
            .choices(choices.map { it.label }, current) { which ->
                if (which != current) {
                    settings.edit().putString(ManagerKeys.THEME, choices[which].key).apply()
                    recreate()
                }
            }
            .button("Cancel")
            .show()
    }

    private fun chooseColors() {
        val choices = ColorChoice.entries
        val current = choices.indexOf(colorChoice())
        dialog().title("Colours")
            .choices(choices.map { it.label }, current) { which ->
                if (which != current) {
                    settings.edit().putString(ManagerKeys.COLORS, choices[which].key).apply()
                    recreate()
                }
            }
            .button("Cancel")
            .show()
    }

    // ------------------------------------------------------------ installer

    private fun installerSummary(): String {
        val chosen = InstallerChoice.fromKey(settings.getString(ManagerKeys.INSTALLER, null))
        val su = RootInstall.available()
        return when {
            chosen == InstallerChoice.ROOT && su -> "Root: installs with pm through su, without Android's dialog"
            chosen == InstallerChoice.ROOT -> "Android's installer (root was chosen, but su isn't on this phone any more)"
            else -> "Android's installer: you confirm each install"
        }
    }

    private fun chooseInstaller() {
        if (State.busy) return toast("Not while the manager is working.")
        if (!RootInstall.available()) {
            dialog().icon(Icon.TERMINAL).title("Installer")
                .message("The manager uses Android's installer, and you confirm each install in its dialog.\n\n" +
                    "A root installer (pm through su) is offered on rooted phones only; su wasn't found on this phone.")
                .button("OK", ButtonStyle.PRIMARY).show()
            return
        }
        val choices = InstallerChoice.entries
        val current = choices.indexOf(InstallerChoice.fromKey(settings.getString(ManagerKeys.INSTALLER, null)))
        dialog().title("Installer")
            .choices(choices.map { it.label }, current) { which ->
                val pick = choices[which]
                if (pick == InstallerChoice.ROOT && which != current) {
                    confirm("Install with root", icon = Icon.TERMINAL, message = "The patched Discord is installed with pm through su, without Android's " +
                        "dialog. Your root manager (Magisk, KernelSU, APatch) asks once whether to allow the manager.\n\n" +
                        "A Discord signed with a different key still has to be uninstalled first; the manager asks before that.") {
                        settings.edit().putString(ManagerKeys.INSTALLER, pick.key).apply()
                        render()
                    }
                } else {
                    settings.edit().putString(ManagerKeys.INSTALLER, pick.key).apply()
                    render()
                }
            }
            .button("Cancel")
            .show()
    }

    // ------------------------------------------------------------ work files

    private fun clearWorkFiles() {
        if (State.busy) return toast("Not while the manager is working.")
        val pending = Pending.load(this) != null
        confirm("Clear work files?", "Delete the manager's work files (copies of Discord's APKs) and its cache?" +
            (if (pending) " The patched Discord that is waiting to be installed is deleted too." else "") +
            "\n\nThe signing key, the kept patched APKs and the install logs stay.", ok = "Delete", danger = true, icon = Icon.DELETE) {
            val app = applicationContext
            Io.executor.execute {
                if (State.busy) return@execute
                Pending.clear(app)
                Workspace(app).clear()
                app.cacheDir.listFiles()?.forEach { it.deleteRecursively() }
                Workspace(app) // recreates the empty work folders
                onUi {
                    toast("Work files deleted")
                    render()
                }
            }
        }
    }

    private fun deleteKept() {
        if (State.busy) return toast("Not while the manager is working.")
        confirm("Delete kept APKs?", "Delete the patched APK files kept after the last install? Export them first if " +
            "you want to keep a copy.", ok = "Delete", danger = true, icon = Icon.DELETE) {
            val app = applicationContext
            Io.executor.execute {
                PatchJob.deleteKeptApks(app)
                onUi {
                    toast("Kept APKs deleted")
                    render()
                }
            }
        }
    }

    // ------------------------------------------------------------ export

    private fun exportApks() {
        if (keptApks(this).isEmpty()) {
            return toast("No patched APKs are kept. Turn on \"Keep patched APKs\" and patch again.")
        }
        try {
            startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE), REQUEST_EXPORT)
        } catch (e: ActivityNotFoundException) {
            toast("No folder picker is available on this phone.")
        }
    }

    private fun export(tree: Uri) {
        val app = applicationContext
        val files = keptApks(app)
        toast("Exporting ${files.size} file(s)…")
        Io.executor.execute {
            val result = runCatching {
                val resolver = app.contentResolver
                val parent = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
                val now = Calendar.getInstance()
                val name = ExportNames.folder(now.get(Calendar.YEAR), now.get(Calendar.MONTH) + 1, now.get(Calendar.DAY_OF_MONTH),
                    now.get(Calendar.HOUR_OF_DAY), now.get(Calendar.MINUTE), now.get(Calendar.SECOND))
                val dir = DocumentsContract.createDocument(resolver, parent, DocumentsContract.Document.MIME_TYPE_DIR, name)
                    ?: throw java.io.IOException("Couldn't create a folder there")
                for (f in files) {
                    val doc = DocumentsContract.createDocument(resolver, dir, APK_MIME, f.name)
                        ?: throw java.io.IOException("Couldn't create ${f.name}")
                    val out = resolver.openOutputStream(doc, "w") ?: throw java.io.IOException("Couldn't write ${f.name}")
                    out.use { o -> f.inputStream().use { it.copyTo(o, 1 shl 16) } }
                }
                name
            }
            onUi {
                result.fold(
                    { toast("Saved ${files.size} file(s) in the folder $it") },
                    { toast("Export failed: ${it.message ?: it.javaClass.simpleName}") },
                )
            }
        }
    }

    // ------------------------------------------------------------ Fushicho logs from Discord

    /**
     * Lets the user pick one of Fushicho's log files inside the patched Discord (through Discord's
     * own files entry in the system file picker, which needs files access) and share it. The
     * manager never reads Discord's data itself: it only passes on the file the user picked.
     */
    private fun pickLogToShare() {
        dialog().icon(Icon.SHARE).title("Share a Fushicho log")
            .message("In the file picker, open the side menu and choose Discord, then open files › fushicho › logs " +
                "and pick loader.log (or core.log, or a crash file).\n\nDiscord only shows up there if it was " +
                "patched with \"Show Discord's files in the Files app\" on. Logs can contain your user ID and server " +
                "names: check them before sharing them publicly.")
            .button("Cancel")
            .button("Choose file", ButtonStyle.PRIMARY) {
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*")
                try {
                    startActivityForResult(intent, REQUEST_LOG)
                } catch (e: ActivityNotFoundException) {
                    toast("No file picker is available on this phone.")
                }
            }
            .show()
    }

    private fun shareLog(uri: Uri) {
        val send = Intent(Intent.ACTION_SEND)
            .setType("text/plain")
            .putExtra(Intent.EXTRA_STREAM, uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        send.clipData = ClipData.newRawUri("Fushicho log", uri)
        try {
            startActivity(Intent.createChooser(send, "Share log").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        } catch (e: Exception) {
            toast("Could not share the file: ${e.message}")
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val uri = data?.data
        if (resultCode != RESULT_OK || uri == null) return
        when (requestCode) {
            REQUEST_LOG -> shareLog(uri)
            REQUEST_EXPORT -> export(uri)
        }
    }

    companion object {
        private const val REQUEST_LOG = 1
        private const val REQUEST_EXPORT = 2
        private const val APK_MIME = "application/vnd.android.package-archive"

        /** The patched APKs kept after the last install (Settings › Keep patched APKs), for export. */
        private fun keptApks(context: Context): List<File> = PatchJob.keptApks(context)
    }
}

