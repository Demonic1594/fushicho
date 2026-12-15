// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.DocumentsContract
import android.widget.TextView
import dev.fushicho.manager.core.ExportNames
import dev.fushicho.manager.core.InstallerChoice
import dev.fushicho.manager.core.ManagerKeys
import dev.fushicho.manager.core.PatchChoiceKeys
import dev.fushicho.manager.core.ThemeChoice
import dev.fushicho.manager.core.WorkFiles
import dev.fushicho.manager.ui.ScreenActivity
import java.io.File
import java.util.Calendar

/** Settings: theme, patched APKs, work files, installer, Play Protect hint, permissions, logs, about. */
class SettingsActivity : ScreenActivity() {
    private lateinit var exportSummary: TextView
    private lateinit var workSummary: TextView
    private lateinit var installerSummary: TextView
    private lateinit var playProtectSummary: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val column = setScreen("Settings", up = true)

        heading(column, "Appearance")
        val look = card(column)
        actionRow(look, "Theme", themeChoice().label, ::chooseTheme)

        heading(column, "Patched APKs")
        val apks = card(column)
        switchRow(apks, "Keep patched APKs", "Keep the patched APK files after installing, to export or reinstall them.",
            settings.getBoolean(PatchChoiceKeys.KEEP_PATCHED_APKS, false)) { _, on ->
            settings.edit().putBoolean(PatchChoiceKeys.KEEP_PATCHED_APKS, on).apply()
        }
        exportSummary = actionRow(apks, "Export patched APKs", "…", ::exportApks)
        workSummary = actionRow(apks, "Clear work files and cache", "…", ::clearWorkFiles)

        heading(column, "Installing")
        val inst = card(column)
        installerSummary = actionRow(inst, "Installer", "…", ::chooseInstaller)
        playProtectSummary = actionRow(inst, "Show the Play Protect hint again", "…") {
            settings.edit().putBoolean(ManagerKeys.PLAY_PROTECT_DISMISSED, false).apply()
            toast("The hint is shown again before the next install.")
            render()
        }
        actionRow(inst, "Permissions", "Install apps, notifications, battery optimisation") {
            startActivity(Intent(this, PermissionsActivity::class.java))
        }

        heading(column, "Logs")
        val logs = card(column)
        actionRow(logs, "Install logs", "Every patch and install attempt, to share when reporting a problem") {
            ManagerDialogs.installLogs(this)
        }
        actionRow(logs, "Share a Fushicho log from Discord", "loader.log, core.log or a crash file (needs files access)",
            ::pickLogToShare)

        heading(column, "About")
        val about = card(column)
        actionRow(about, "Help and troubleshooting", "Common problems and their fixes") {
            startActivity(Intent(this, HelpActivity::class.java))
        }
        actionRow(about, "About and license", "Fushicho Manager ${ManagerDialogs.appVersion(this)} · GPL-3.0-or-later") {
            ManagerDialogs.about(this)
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
            val work = Workspace(app)
            val workBytes = if (State.busy) -1 else WorkFiles.size(listOf(work.root, app.cacheDir))
            onUi {
                exportSummary.text = if (kept.isEmpty()) {
                    "No patched APKs are kept right now. Turn on \"Keep patched APKs\" and patch again."
                } else {
                    "${kept.size} file(s), ${WorkFiles.human(keptBytes)}: save them to a folder you choose"
                }
                workSummary.text = if (workBytes < 0) "Not while the manager is working" else
                    "${WorkFiles.human(workBytes)}. The signing key and the install logs are kept."
            }
        }
    }

    // ------------------------------------------------------------ theme

    private fun chooseTheme() {
        val choices = ThemeChoice.entries
        val current = choices.indexOf(themeChoice())
        AlertDialog.Builder(this).setTitle("Theme")
            .setSingleChoiceItems(choices.map { it.label }.toTypedArray(), current) { d, which ->
                d.dismiss()
                if (which != current) {
                    settings.edit().putString(ManagerKeys.THEME, choices[which].key).apply()
                    recreate()
                }
            }
            .setNegativeButton(android.R.string.cancel, null)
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
            AlertDialog.Builder(this).setTitle("Installer")
                .setMessage("The manager uses Android's installer, and you confirm each install in its dialog.\n\n" +
                    "A root installer (pm through su) is offered on rooted phones only; su wasn't found on this phone.")
                .setPositiveButton(android.R.string.ok, null).show()
            return
        }
        val choices = InstallerChoice.entries
        val current = choices.indexOf(InstallerChoice.fromKey(settings.getString(ManagerKeys.INSTALLER, null)))
        AlertDialog.Builder(this).setTitle("Installer")
            .setSingleChoiceItems(choices.map { it.label }.toTypedArray(), current) { d, which ->
                d.dismiss()
                val pick = choices[which]
                if (pick == InstallerChoice.ROOT && which != current) {
                    confirm("Install with root", "The patched Discord is installed with pm through su, without Android's " +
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
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    // ------------------------------------------------------------ work files

    private fun clearWorkFiles() {
        if (State.busy) return toast("Not while the manager is working.")
        val pending = Pending.load(this) != null
        val kept = keptApks(this).isNotEmpty()
        confirm("Clear work files", "Delete the manager's work files (copies of Discord's APKs) and its cache?" +
            (if (pending) " The patched Discord that is waiting to be installed is deleted too." else "") +
            (if (kept) " Kept patched APKs that you haven't exported are deleted too." else "") +
            "\n\nThe signing key and the install logs are kept.", ok = "Delete") {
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
        AlertDialog.Builder(this).setTitle("Share a Fushicho log")
            .setMessage("In the file picker, open the side menu and choose Discord, then open files › fushicho › logs " +
                "and pick loader.log (or core.log, or a crash file).\n\nDiscord only shows up there if it was " +
                "patched with \"Show Discord's files in the Files app\" on. Logs can contain your user ID and server " +
                "names: check them before sharing them publicly.")
            .setPositiveButton("Choose file") { _, _ ->
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*")
                try {
                    startActivityForResult(intent, REQUEST_LOG)
                } catch (e: ActivityNotFoundException) {
                    toast("No file picker is available on this phone.")
                }
            }
            .setNegativeButton(android.R.string.cancel, null)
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

        /**
         * The patched APKs kept after an install (Settings › Keep patched APKs), for export. Reads
         * the patch output folder; the patch pipeline's own list of kept APKs replaces this when the
         * two are merged.
         */
        private fun keptApks(context: Context): List<File> =
            Workspace(context).out.listFiles().orEmpty().filter { it.isFile && it.name.endsWith(".apk") }.sortedBy { it.name }
    }
}

