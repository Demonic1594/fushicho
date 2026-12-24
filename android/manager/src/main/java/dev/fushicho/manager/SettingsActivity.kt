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
import android.text.InputType
import android.text.method.PasswordTransformationMethod
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import dev.fushicho.manager.core.ApkSigningKey
import dev.fushicho.manager.core.ColorChoice
import dev.fushicho.manager.core.ExportNames
import dev.fushicho.manager.core.InstallerChoice
import dev.fushicho.manager.core.KeyBackup
import dev.fushicho.manager.core.ManagerKeys
import dev.fushicho.manager.core.PatchChoiceKeys
import dev.fushicho.manager.core.SaveTarget
import dev.fushicho.manager.core.SettingsBackup
import dev.fushicho.manager.core.SigningKey
import dev.fushicho.manager.core.ThemeChoice
import dev.fushicho.manager.core.Themes
import dev.fushicho.manager.core.WorkFiles
import dev.fushicho.manager.ui.ButtonStyle
import dev.fushicho.manager.ui.CardTone
import dev.fushicho.manager.ui.Design
import dev.fushicho.manager.ui.Icon
import dev.fushicho.manager.ui.ScreenActivity
import dev.fushicho.manager.ui.Space
import dev.fushicho.manager.ui.Tab
import java.io.File
import java.io.IOException
import java.util.Calendar

/**
 * Settings: theme and colours, patched APKs, work files, installer, Play Protect hint, permissions,
 * backups (signing key and manager settings), logs, help and about.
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

        ui.section(column, "Backup")
        val backup = ui.card(column, paddingDp = Space.XS)
        ui.row(backup, Icon.KEY, "Back up signing key",
            "Save the key your patched Discord is signed with to a file, protected by a password", onClick = ::backUpKey)
        ui.row(backup, Icon.UPDATE, "Restore signing key",
            "Use a key from a backup after reinstalling the manager or on a new phone", onClick = ::restoreKey)
        ui.row(backup, Icon.DOWNLOAD, "Export manager settings",
            "Theme, installer and patch options as a JSON file (not the signing key)", onClick = ::exportSettings)
        ui.row(backup, Icon.FOLDER, "Import manager settings", "From a file saved with Export manager settings",
            onClick = ::importSettings)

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
        // The password question was open when the screen was recreated (rotation): ask again, or the
        // empty file the picker made would stay behind and look like a backup.
        savedInstanceState?.getString(KEY_BACKUP_TARGET)?.let { askBackupPassword(Uri.parse(it)) }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        backupTarget?.let { outState.putString(KEY_BACKUP_TARGET, it.toString()) }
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

    // ------------------------------------------------------------ signing key backup

    /**
     * Back up: explain, pick where to save (system picker), then ask for the password and write
     * the encrypted file ([KeyBackup]). The password is asked last so it never waits in memory
     * while another app (the picker) is open.
     */
    private fun backUpKey() {
        if (State.busy) return toast("Not while the manager is working.")
        val app = applicationContext
        Io.executor.execute {
            val sha = runCatching { SigningKey.loadExisting(Workspace(app).signingKeystore)?.certificateSha256() }
            onUi {
                sha.fold({ fingerprint ->
                    if (fingerprint == null) {
                        toast("There is no signing key yet. The manager makes one the first time it patches Discord.")
                    } else {
                        dialog().icon(Icon.KEY).title("Back up signing key")
                            .message("With this file, a reinstalled manager (or the manager on a new phone) can update your " +
                                "patched Discord in place, so you stay signed in.\n\n" +
                                "Keep it private. Anyone who has the file and its password can sign \"updates\" that install " +
                                "over your patched Discord.\n\nKey fingerprint (SHA-256):\n${KeyBackup.spaced(fingerprint)}")
                            .button("Cancel")
                            .button("Choose where to save", ButtonStyle.PRIMARY) {
                                val now = Calendar.getInstance()
                                pickToCreate(KeyBackup.MIME_TYPE, KeyBackup.fileName(now.get(Calendar.YEAR),
                                    now.get(Calendar.MONTH) + 1, now.get(Calendar.DAY_OF_MONTH)), REQUEST_KEY_BACKUP)
                            }
                            .show()
                    }
                }, { toast("The signing key can't be read: ${it.message ?: it.javaClass.simpleName}") })
            }
        }
    }

    /** The file the backup password is being asked for (see [onSaveInstanceState]). */
    private var backupTarget: Uri? = null

    private fun askBackupPassword(target: Uri) {
        backupTarget = target
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val first = passwordField(box, "Password", "At least ${KeyBackup.MIN_PASSWORD_LENGTH} characters. Without it the " +
            "file can't be opened, and nobody can recover it.")
        val second = passwordField(box, "Repeat the password", null)
        dialog().icon(Icon.KEY).title("Protect the backup")
            .message("The key is encrypted with this password before it is written to the file.")
            .view(box)
            .button("Cancel") { discardDocument(target) }
            .onCancel { discardDocument(target) }
            .checkedButton("Save") {
                val password = chars(first.edit)
                val repeat = chars(second.edit)
                val problem = KeyBackup.passwordProblem(password, repeat)
                KeyBackup.wipe(repeat)
                if (problem != null) {
                    KeyBackup.wipe(password)
                    if (password.size >= KeyBackup.MIN_PASSWORD_LENGTH) second.error(problem) else first.error(problem)
                    return@checkedButton false
                }
                writeKeyBackup(target, password)
                true
            }
            .onDismiss {
                backupTarget = null
                first.edit.text.clear()
                second.edit.text.clear()
            }
            .show()
    }

    /** Encrypts the key into [target] off the main thread, then clears [password]. */
    private fun writeKeyBackup(target: Uri, password: CharArray) {
        val app = applicationContext
        toast("Encrypting the key…")
        Io.executor.execute {
            val result = runCatching {
                val key = SigningKey.loadExisting(Workspace(app).signingKeystore) ?: throw IOException("There is no signing key yet.")
                SaveTarget.save(Document(app, target)) { KeyBackup.encrypt(key.apkSigner(), password) }
                key.certificateSha256()
            }
            KeyBackup.wipe(password)
            onUi {
                result.fold({ fingerprint ->
                    dialog().icon(Icon.KEY, CardTone.SUCCESS).title("Signing key saved")
                        .message("Keep the file and its password somewhere safe, apart from each other if you can. To use " +
                            "it, open Settings › Restore signing key in the manager.\n\nKey fingerprint (SHA-256):\n" +
                            KeyBackup.spaced(fingerprint))
                        .button("OK", ButtonStyle.PRIMARY)
                        .show()
                }, { toast("The backup failed: ${it.message ?: it.javaClass.simpleName}") })
            }
        }
    }

    /**
     * Restore: pick the file, check its header, ask for the password, show the key and what it
     * means for the installed Discord, and replace the key only after the user agrees.
     */
    private fun restoreKey() {
        if (State.busy) return toast("Not while the manager is working.")
        dialog().icon(Icon.KEY).title("Restore signing key")
            .message("Pick a file saved with \"Back up signing key\" (its name ends in ${KeyBackup.FILE_EXTENSION}). " +
                "You type its password next, and the manager shows the key before it changes anything.")
            .button("Cancel")
            .button("Choose file", ButtonStyle.PRIMARY) { pickToOpen(REQUEST_KEY_RESTORE) }
            .show()
    }

    private fun onKeyBackupPicked(uri: Uri) {
        val app = applicationContext
        Io.executor.execute {
            val result = runCatching {
                val bytes = readCapped(app, uri, KeyBackup.MAX_FILE_BYTES)
                KeyBackup.readHeader(bytes)
                bytes
            }
            onUi {
                result.fold({ askRestorePassword(it, null) }, { e ->
                    dialog().icon(Icon.WARNING, CardTone.ERROR).title("Can't use this file")
                        .message(e.message ?: e.javaClass.simpleName)
                        .button("OK", ButtonStyle.PRIMARY)
                        .show()
                })
            }
        }
    }

    private fun askRestorePassword(file: ByteArray, error: String?) {
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val field = passwordField(box, "Password", "The password you chose when you made the backup.")
        if (error != null) field.error(error)
        dialog().icon(Icon.KEY).title("Backup password")
            .view(box)
            .button("Cancel")
            .checkedButton("Open") {
                val password = chars(field.edit)
                if (password.isEmpty()) {
                    field.error("Type the backup's password.")
                    return@checkedButton false
                }
                openKeyBackup(file, password)
                true
            }
            .onDismiss { field.edit.text.clear() }
            .show()
    }

    private fun openKeyBackup(file: ByteArray, password: CharArray) {
        val app = applicationContext
        toast("Checking the password…")
        Io.executor.execute {
            val result = runCatching { KeyBackup.decrypt(file, password) }
            KeyBackup.wipe(password)
            val work = Workspace(app)
            val current = PatchJob.existingKeySha(work)
            // A key file that exists but can't be read is not "no key": say so before replacing it.
            val unreadable = current == null && work.signingKeystore.exists()
            val apps = if (result.isSuccess) runCatching { InstalledApps.read(app, current) }.getOrDefault(emptyList()) else emptyList()
            onUi {
                result.fold({ key -> confirmRestore(key, current, unreadable, apps) }, { e ->
                    if (e is KeyBackup.Failure && e.problem == KeyBackup.Problem.WRONG_PASSWORD) {
                        askRestorePassword(file, e.message)
                    } else {
                        dialog().icon(Icon.WARNING, CardTone.ERROR).title("Can't use this backup")
                            .message(e.message ?: e.javaClass.simpleName)
                            .button("OK", ButtonStyle.PRIMARY)
                            .show()
                    }
                })
            }
        }
    }

    private fun confirmRestore(key: ApkSigningKey, currentSha: String?, currentUnreadable: Boolean, apps: List<InstalledApp>) {
        val sha = KeyBackup.fingerprint(key)
        if (sha.equals(currentSha, ignoreCase = true)) {
            dialog().icon(Icon.KEY, CardTone.SUCCESS).title("Already in use")
                .message("This backup holds the key the manager already uses. Nothing needs to change.\n\n" +
                    "Key fingerprint (SHA-256):\n${KeyBackup.spaced(sha)}")
                .button("OK", ButtonStyle.PRIMARY)
                .show()
            return
        }
        val text = buildString {
            append("Key in the backup (SHA-256):\n${KeyBackup.spaced(sha)}\n\n")
            if (currentSha == null && currentUnreadable) append("The manager's current key file can't be read (it may be " +
                "damaged). Restoring replaces it, so a patched Discord signed with it has to be uninstalled before " +
                "the next install.\n\n")
            else if (currentSha == null) append("The manager has no signing key yet.\n\n")
            else append("The manager's current key:\n${KeyBackup.spaced(currentSha)}\n\n")
            for (a in apps.filter { it.info.isLSPatched }) {
                val name = a.label ?: a.info.packageName
                val signers = a.info.signerSha256
                when {
                    signers.any { it.equals(sha, ignoreCase = true) } -> append("$name is signed with the backup's key. " +
                        "After restoring, the manager can update it in place again, and you stay signed in.\n\n")
                    currentSha != null && signers.any { it.equals(currentSha, ignoreCase = true) } -> append("$name is " +
                        "signed with the current key. After restoring, Android won't install an update over it: the next " +
                        "install has to uninstall it first, which deletes its data and signs you out of Discord.\n\n")
                    else -> append("$name is signed with a different key, so it has to be uninstalled before the next " +
                        "install either way.\n\n")
                }
            }
            if (Pending.load(this@SettingsActivity) != null) append("The patched Discord that is waiting to be installed is " +
                "signed with the current key, so it is deleted. Patch again after restoring.\n\n")
            append("A patched Discord can only be updated with the key it was signed with. Restoring deletes the current " +
                "key from the manager; if you might need it again, cancel and back it up first.")
        }
        confirm("Replace the signing key?", text, ok = "Replace key", danger = true, icon = Icon.KEY) { replaceKey(key) }
    }

    private fun replaceKey(key: ApkSigningKey) {
        val app = applicationContext
        Io.executor.execute {
            val result = runCatching {
                if (State.busy) throw IOException("The manager is working. Try again when it has finished.")
                val work = Workspace(app)
                SigningKey.replace(work.signingKeystore, key)
                // Patched with the old key and not installed yet: no longer fits (see ReadyApks.sameKey).
                Pending.clear(app)
                work.out.deleteRecursively()
            }
            onUi {
                result.fold({ toast("Signing key restored") }, { toast("Restoring the key failed: ${it.message ?: it.javaClass.simpleName}") })
            }
        }
    }

    // ------------------------------------------------------------ manager settings backup

    private fun exportSettings() {
        val now = Calendar.getInstance()
        pickToCreate(SettingsBackup.MIME_TYPE, SettingsBackup.fileName(now.get(Calendar.YEAR), now.get(Calendar.MONTH) + 1,
            now.get(Calendar.DAY_OF_MONTH)), REQUEST_SETTINGS_EXPORT)
    }

    private fun writeSettings(target: Uri) {
        val app = applicationContext
        val text = SettingsBackup.export(settings.all)
        Io.executor.execute {
            val result = runCatching { SaveTarget.save(Document(app, target)) { text.toByteArray(Charsets.UTF_8) } }
            onUi {
                result.fold({ toast("Manager settings saved") }, { toast("Export failed: ${it.message ?: it.javaClass.simpleName}") })
            }
        }
    }

    private fun importSettings() {
        if (State.busy) return toast("Not while the manager is working.")
        pickToOpen(REQUEST_SETTINGS_IMPORT)
    }

    private fun onSettingsPicked(uri: Uri) {
        val app = applicationContext
        Io.executor.execute {
            val result = runCatching {
                val bytes = readCapped(app, uri, SettingsBackup.MAX_FILE_BYTES)
                if (bytes.size > SettingsBackup.MAX_FILE_BYTES) throw SettingsBackup.Invalid("The file is too big to be a settings file.")
                SettingsBackup.parse(String(bytes, Charsets.UTF_8))
            }
            onUi {
                result.fold(::confirmImport, { e ->
                    dialog().icon(Icon.WARNING, CardTone.ERROR).title("Can't use this file")
                        .message(e.message ?: e.javaClass.simpleName)
                        .button("OK", ButtonStyle.PRIMARY)
                        .show()
                })
            }
        }
    }

    private fun confirmImport(imported: SettingsBackup.Imported) {
        if (imported.values.isEmpty()) {
            return toast("The file has no settings this manager can use.")
        }
        val text = buildString {
            append("These settings are replaced with the ones in the file:\n")
            for (key in imported.values.keys) append("• ${SettingsBackup.label(key)}\n")
            if (imported.skipped.isNotEmpty()) {
                val names = imported.skipped.take(5).joinToString { it.take(40) } + if (imported.skipped.size > 5) ", …" else ""
                append("\nSkipped (not valid here): $names\n")
            }
            append("\nThe signing key and plugin folder access don't change.")
        }
        confirm("Import manager settings?", text, ok = "Import", icon = Icon.FOLDER) {
            if (State.busy) return@confirm toast("Not while the manager is working.")
            val edit = settings.edit()
            for ((key, value) in imported.values) {
                when (value) {
                    null -> edit.remove(key)
                    is Boolean -> edit.putBoolean(key, value)
                    is String -> edit.putString(key, value)
                }
            }
            edit.apply()
            toast("Manager settings imported")
            recreate() // the theme or colours may have changed
        }
    }

    // ------------------------------------------------------------ files and password fields

    private fun pickToCreate(mime: String, name: String, request: Int) {
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType(mime)
            .putExtra(Intent.EXTRA_TITLE, name)
        try {
            startActivityForResult(intent, request)
        } catch (e: ActivityNotFoundException) {
            toast("No file picker is available on this phone.")
        }
    }

    private fun pickToOpen(request: Int) {
        // "*/*": a .fushichokey file has no MIME type of its own, and file managers label JSON differently.
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
        try {
            startActivityForResult(intent, request)
        } catch (e: ActivityNotFoundException) {
            toast("No file picker is available on this phone.")
        }
    }

    /** Deletes the empty file the picker created when the backup is cancelled (see [SaveTarget.discard]). */
    private fun discardDocument(uri: Uri) {
        val app = applicationContext
        Io.executor.execute { SaveTarget.discard(Document(app, uri)) }
    }

    /** A file from the system picker. */
    private class Document(private val context: Context, private val uri: Uri) : SaveTarget {
        override fun isEmpty(): Boolean =
            runCatching { context.contentResolver.openInputStream(uri)?.use { it.read() == -1 } }.getOrNull() == true

        override fun write(bytes: ByteArray) {
            val resolver = context.contentResolver
            // Some providers only know "w", which may leave the end of an older, longer file in place:
            // a key backup with that behind it can't be opened.
            val out = runCatching { resolver.openOutputStream(uri, "wt") }.getOrNull()
                ?: (if (isEmpty()) resolver.openOutputStream(uri, "w") else null)
                ?: throw IOException("Couldn't write the file. Try again with a new file name.")
            out.use { it.write(bytes) }
        }

        override fun delete() {
            runCatching { DocumentsContract.deleteDocument(context.contentResolver, uri) }
        }
    }

    private fun passwordField(parent: LinearLayout, label: String, helper: String?): Design.Field {
        val field = ui.field(parent, label, null, null, helper, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
        // Design.field calls setSingleLine after the input type, which swaps in a transformation
        // that shows the text: hide it again.
        field.edit.transformationMethod = PasswordTransformationMethod.getInstance()
        return field
    }

    /** The field's text as a char array (no String copy), for [KeyBackup.wipe] afterwards. */
    private fun chars(edit: EditText): CharArray {
        val text = edit.text
        return CharArray(text.length).also { text.getChars(0, text.length, it, 0) }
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
            REQUEST_KEY_BACKUP -> askBackupPassword(uri)
            REQUEST_KEY_RESTORE -> onKeyBackupPicked(uri)
            REQUEST_SETTINGS_EXPORT -> writeSettings(uri)
            REQUEST_SETTINGS_IMPORT -> onSettingsPicked(uri)
        }
    }

    companion object {
        private const val KEY_BACKUP_TARGET = "backupTarget"
        private const val REQUEST_LOG = 1
        private const val REQUEST_EXPORT = 2
        private const val REQUEST_KEY_BACKUP = 3
        private const val REQUEST_KEY_RESTORE = 4
        private const val REQUEST_SETTINGS_EXPORT = 5
        private const val REQUEST_SETTINGS_IMPORT = 6
        private const val APK_MIME = "application/vnd.android.package-archive"

        /** The patched APKs kept after the last install (Settings › Keep patched APKs), for export. */
        private fun keptApks(context: Context): List<File> = PatchJob.keptApks(context)

        /** Reads at most [max] + 1 bytes, so a file that is too big is noticed without reading all of it. */
        private fun readCapped(context: Context, uri: Uri, max: Int): ByteArray {
            val input = context.contentResolver.openInputStream(uri) ?: throw IOException("Couldn't open the file")
            return input.use { stream ->
                val out = java.io.ByteArrayOutputStream()
                val buf = ByteArray(8192)
                while (out.size() <= max) {
                    val n = stream.read(buf, 0, minOf(buf.size, max + 1 - out.size()))
                    if (n < 0) break
                    out.write(buf, 0, n)
                }
                out.toByteArray()
            }
        }
    }
}

