// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.DocumentsContract
import android.provider.OpenableColumns
import android.view.Gravity
import android.view.ViewGroup
import android.widget.LinearLayout
import dev.fushicho.manager.core.ConfigJson
import dev.fushicho.manager.core.DiscordState
import dev.fushicho.manager.core.FushichoFolder
import dev.fushicho.manager.core.HomeCards
import dev.fushicho.manager.core.ManagerKeys
import dev.fushicho.manager.core.PluginFiles
import dev.fushicho.manager.core.PluginHeader
import dev.fushicho.manager.core.PluginInfo
import dev.fushicho.manager.core.WorkFiles
import dev.fushicho.manager.ui.ScreenActivity

/**
 * Fushicho's plugins and safe mode in a patched Discord, without root. Works through Discord's
 * documents provider, which is only there when Discord was patched with files access: the user
 * grants Discord's folder once (ACTION_OPEN_DOCUMENT_TREE, kept with a persistable permission),
 * then the manager lists the `.js` files in `files/fushicho/plugins`, adds and deletes plugins, and switches
 * `safeMode` in `files/fushicho/config.json` (only that value changes, see [ConfigJson]).
 */
class PluginsActivity : ScreenActivity() {
    private lateinit var content: LinearLayout
    private var apps: List<InstalledApp> = emptyList()
    private var target: String? = null

    /** What was read from the granted folder (null while loading). */
    private var loaded: Loaded? = null

    private sealed class Loaded {
        class Ok(val docs: FushichoDocs, val home: FushichoDocs.Home, val plugins: List<Pair<PluginInfo, FushichoDocs.Child>>,
            val safeMode: Boolean?, val configProblem: String?) : Loaded()
        class Failed(val message: String, val repick: Boolean) : Loaded()
        object NoGrant : Loaded()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val column = setScreen("Plugins", up = true)
        body(column, "Plugins are JavaScript files that Fushicho runs inside Discord. Changes apply the next time Discord " +
            "starts; close Discord first (swipe it away from recent apps).", secondary = true)
        content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(12), 0, 0)
        }
        column.addView(content)
        target = savedInstanceState?.getString(KEY_TARGET)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(KEY_TARGET, target)
    }

    override fun onResume() {
        super.onResume()
        reload()
    }

    /** Reads the installed Discords, then the granted folder of the chosen one. */
    private fun reload() {
        val app = applicationContext
        Io.executor.execute {
            val found = runCatching { InstalledApps.read(app, PatchJob.existingKeySha(Workspace(app))) }.getOrDefault(emptyList())
                .filter { it.info.isLSPatched && it.state != DiscordState.OTHER_PATCH }
            val pick = target?.takeIf { t -> found.any { it.info.packageName == t } }
                ?: found.firstOrNull { grantFor(it.info.packageName) != null }?.info?.packageName
                ?: found.firstOrNull()?.info?.packageName
            val app0 = found.firstOrNull { it.info.packageName == pick }
            val result = if (app0 == null || !app0.filesAccess) null else load(app0.info.packageName)
            onUi {
                apps = found
                target = pick
                loaded = result
                render()
            }
        }
    }

    private fun load(pkg: String): Loaded {
        val tree = grantFor(pkg) ?: return Loaded.NoGrant
        return try {
            val docs = FushichoDocs(contentResolver, tree)
            val home = docs.home()
            val plugins = docs.plugins(home)
            var safe: Boolean? = null
            var problem: String? = null
            home.config?.let { cfg ->
                try {
                    safe = ConfigJson.safeMode(docs.readAll(cfg.id, MAX_CONFIG).toString(Charsets.UTF_8))
                } catch (e: ConfigJson.Invalid) {
                    problem = e.message
                } catch (e: Exception) {
                    problem = "config.json can't be read: ${e.message}"
                }
            }
            Loaded.Ok(docs, home, plugins, safe, problem)
        } catch (e: FushichoDocs.Problem) {
            Loaded.Failed(e.message.orEmpty(), e.repick)
        } catch (e: SecurityException) {
            Loaded.Failed("The manager no longer has access to Discord's folder (for example after Discord was reinstalled). " +
                "Choose it again.", repick = true)
        } catch (e: Exception) {
            Loaded.Failed("Discord's folder can't be read: ${e.message ?: e.javaClass.simpleName}. If Discord was patched " +
                "again without files access, the folder is gone.", repick = true)
        }
    }

    // ------------------------------------------------------------ grants

    private fun grantKey(pkg: String) = ManagerKeys.PLUGIN_TREE_PREFIX + pkg

    /** The granted folder of [pkg], if the persisted permission is still there. */
    private fun grantFor(pkg: String): Uri? {
        val saved = settings.getString(grantKey(pkg), null)?.let(Uri::parse) ?: return null
        val held = contentResolver.persistedUriPermissions.any { it.uri == saved && it.isReadPermission && it.isWritePermission }
        return saved.takeIf { held }
    }

    private fun chooseFolder(pkg: String) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        // Open the picker on Discord's folder (only a hint: the picker may ignore it).
        runCatching {
            @Suppress("DEPRECATION")
            val dataDir = packageManager.getApplicationInfo(pkg, 0).dataDir
            intent.putExtra(DocumentsContract.EXTRA_INITIAL_URI, DocumentsContract.buildDocumentUri(FushichoFolder.authorityFor(pkg), dataDir))
        }
        try {
            startActivityForResult(intent, REQUEST_TREE)
        } catch (e: ActivityNotFoundException) {
            toast("No folder picker is available on this phone.")
        }
    }

    private fun onTreePicked(uri: Uri, flags: Int) {
        val pkg = FushichoFolder.packageOf(uri.authority)
        if (pkg == null || apps.none { it.info.packageName == pkg }) {
            AlertDialog.Builder(this).setTitle("That isn't Discord's folder")
                .setMessage("In the picker, open the side menu (☰) and choose the patched Discord, then tap \"Use this folder\".")
                .setPositiveButton("Try again") { _, _ -> target?.let(::chooseFolder) }
                .setNegativeButton(android.R.string.cancel, null)
                .show()
            return
        }
        val mode = flags and (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        try {
            contentResolver.takePersistableUriPermission(uri, mode)
        } catch (e: SecurityException) {
            return toast("Android didn't let the manager keep access to that folder: ${e.message}")
        }
        // One grant per Discord: a new one replaces the old.
        settings.getString(grantKey(pkg), null)?.let(Uri::parse)?.takeIf { it != uri }?.let(::release)
        settings.edit().putString(grantKey(pkg), uri.toString()).apply()
        target = pkg
        reload()
    }

    private fun release(uri: Uri) {
        runCatching {
            contentResolver.releasePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }
    }

    private fun forget(pkg: String) {
        settings.getString(grantKey(pkg), null)?.let(Uri::parse)?.let(::release)
        settings.edit().remove(grantKey(pkg)).apply()
        reload()
    }

    // ------------------------------------------------------------ rendering

    private fun render() {
        content.removeAllViews()
        val app = apps.firstOrNull { it.info.packageName == target }
        if (app == null) {
            val c = card(content)
            title(c, "No patched Discord", 16f)
            body(c, "Install Fushicho from the home screen first. Plugins are managed here once Discord is patched with " +
                "\"Show Discord's files in the Files app\" on.", secondary = true)
            return
        }
        if (apps.size > 1) {
            val c = card(content)
            actionRow(c, "Discord: ${HomeCards.title(app.info.packageName, app.separate, app.label)}",
                "${app.info.packageName} · tap to choose another") { chooseTarget() }
        }
        if (!app.filesAccess) {
            val c = card(content)
            title(c, "Files access is off", 16f)
            body(c, "The manager reaches Fushicho's folder through Discord's own files entry, which is only there when " +
                "Discord was patched with \"Show Discord's files in the Files app\".\n\nTo turn it on: on the home screen, " +
                "tap Patch again (or Update loader), switch on \"Show Discord's files in the Files app\" and install. " +
                "Discord is updated in place, so you stay logged in.", secondary = true)
            buttonRow(c, button("Back to home", ButtonStyle.TONAL) { finish() })
            return
        }
        when (val l = loaded) {
            null -> body(content, "Reading Discord's folder…", secondary = true)
            Loaded.NoGrant -> {
                val c = card(content)
                title(c, "Allow access to Discord's folder", 16f)
                body(c, "Android's folder picker opens on the patched Discord's folder. Tap \"Use this folder\" and then " +
                    "\"Allow\". If it opens somewhere else, open the side menu (☰) and choose Discord.\n\nThe manager " +
                    "only uses files/fushicho in it (plugins and config.json). You can take the access back here at any time.",
                    secondary = true)
                buttonRow(c, button("Choose folder", ButtonStyle.FILLED) { chooseFolder(app.info.packageName) })
            }
            is Loaded.Failed -> {
                val c = card(content)
                title(c, "Can't open Fushicho's folder", 16f)
                body(c, l.message, secondary = true)
                buttonRow(c,
                    if (l.repick) button("Choose folder", ButtonStyle.FILLED) { chooseFolder(app.info.packageName) }
                    else button("Try again", ButtonStyle.FILLED) { reload() },
                    button("Open Discord", ButtonStyle.TONAL) { openDiscord(app.info.packageName) })
            }
            is Loaded.Ok -> renderLoaded(app, l)
        }
    }

    private fun renderLoaded(app: InstalledApp, l: Loaded.Ok) {
        if (l.safeMode != null || l.configProblem != null) {
            val c = card(content)
            if (l.safeMode != null) {
                switchRow(c, "Safe mode", "Starts Discord without plugins and JavaScript tweaks, to get past a plugin " +
                    "that breaks it. Fushicho's settings stay reachable.", l.safeMode) { box, on -> setSafeMode(l, on, box) }
            }
            l.configProblem?.let { body(c, it).setTextColor(palette.error) }
        }

        heading(content, "Plugins (${l.plugins.size})")
        val list = card(content)
        if (l.plugins.isEmpty()) body(list, "No plugins yet.", secondary = true)
        l.plugins.forEachIndexed { i, (info, child) ->
            if (i > 0) list.addView(divider())
            val head = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
                setPadding(0, dp(6), 0, 0)
            }
            title(head, info.name, 16f).layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            info.version?.let { head.addView(badge(it)) }
            list.addView(head)
            info.description?.let { body(list, it) }
            body(list, child.name + if (child.size >= 0) " · ${WorkFiles.human(child.size)}" else "", secondary = true, size = 13f)
            buttonRow(list, button("Delete", ButtonStyle.TEXT) { confirmDelete(l, info, child) })
        }
        buttonRow(content,
            button("Add plugin…", ButtonStyle.FILLED, ::warnThenPick),
            button("Open Discord", ButtonStyle.TONAL) { openDiscord(app.info.packageName) })
        buttonRow(content, button("Remove folder access", ButtonStyle.TEXT) {
            confirm("Remove folder access", "The manager forgets Discord's folder. Plugins stay where they are.", ok = "Remove") {
                forget(app.info.packageName)
            }
        })
    }

    private fun divider() = android.view.View(this).apply {
        setBackgroundColor((palette.textSecondary and 0x00FFFFFF) or 0x33000000)
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(1)).apply { topMargin = dp(8); bottomMargin = dp(4) }
    }

    private fun chooseTarget() {
        val labels = apps.map { "${HomeCards.title(it.info.packageName, it.separate, it.label)}\n${it.info.packageName}" }.toTypedArray()
        AlertDialog.Builder(this).setTitle("Which Discord?")
            .setItems(labels) { _, which ->
                target = apps[which].info.packageName
                loaded = null
                render()
                reload()
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun openDiscord(pkg: String) {
        val launch = packageManager.getLaunchIntentForPackage(pkg) ?: return toast("Can't open $pkg")
        try {
            startActivity(launch)
        } catch (e: ActivityNotFoundException) {
            toast("Can't open $pkg")
        }
    }

    // ------------------------------------------------------------ safe mode

    private fun setSafeMode(l: Loaded.Ok, on: Boolean, box: android.widget.Switch) {
        val cfg = l.home.config ?: return
        box.isEnabled = false
        Io.executor.execute {
            val error = runCatching {
                // Read again right before writing, so nothing Discord saved meanwhile is lost.
                val current = l.docs.readAll(cfg.id, MAX_CONFIG).toString(Charsets.UTF_8)
                if (ConfigJson.safeMode(current) != on) {
                    l.docs.writeFile(l.home.id, FushichoFolder.CONFIG, "application/json", ConfigJson.withSafeMode(current, on).toByteArray())
                }
                val after = ConfigJson.safeMode(l.docs.readAll(cfg.id, MAX_CONFIG).toString(Charsets.UTF_8))
                if (after != on) throw java.io.IOException("config.json didn't keep the change")
            }.exceptionOrNull()
            onUi {
                box.isEnabled = true
                if (error == null) {
                    toast(if (on) "Safe mode is on from Discord's next start." else "Safe mode is off from Discord's next start.")
                } else {
                    toast("Couldn't change safe mode: ${error.message ?: error.javaClass.simpleName}")
                }
                reload()
            }
        }
    }

    // ------------------------------------------------------------ add and delete

    private fun warnThenPick() {
        AlertDialog.Builder(this).setTitle("Add a plugin")
            .setMessage("Plugins are not sandboxed: a plugin runs inside Discord with full access to your account, " +
                "including your login token and your messages. Only add plugins you have read, or that come from someone " +
                "you trust.\n\nPick a .js file.")
            .setPositiveButton("Choose file") { _, _ ->
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                try {
                    startActivityForResult(intent, REQUEST_PLUGIN)
                } catch (e: ActivityNotFoundException) {
                    toast("No file picker is available on this phone.")
                }
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun onPluginPicked(uri: Uri) {
        val l = loaded as? Loaded.Ok ?: return
        Io.executor.execute {
            val read = runCatching {
                val (display, size) = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)
                    ?.use { c -> if (c.moveToFirst()) c.getString(0) to (if (c.isNull(1)) -1L else c.getLong(1)) else null to -1L }
                    ?: (null to -1L)
                if (size > PluginFiles.MAX_BYTES) throw java.io.IOException("The file is larger than ${PluginFiles.MAX_BYTES / (1024 * 1024)} MB")
                if (display != null && !display.endsWith(PluginFiles.EXTENSION, ignoreCase = true)) {
                    throw java.io.IOException("\"$display\" isn't a .js file")
                }
                val bytes = (contentResolver.openInputStream(uri) ?: throw java.io.IOException("Can't open the file")).use { input ->
                    val out = java.io.ByteArrayOutputStream()
                    val buf = ByteArray(16 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n < 0) break
                        out.write(buf, 0, n)
                        if (out.size() > PluginFiles.MAX_BYTES) throw java.io.IOException("The file is too large")
                    }
                    out.toByteArray()
                }
                if (!PluginFiles.looksLikeText(bytes)) throw java.io.IOException("This isn't a text file, so it can't be a plugin")
                val name = PluginFiles.safeName(display) ?: throw java.io.IOException("The file name can't be used; rename it to something like my-plugin.js")
                Triple(name, bytes, PluginHeader.parse(name, String(bytes, Charsets.UTF_8)))
            }
            onUi {
                read.fold(
                    { (name, bytes, info) -> confirmAdd(l, name, bytes, info) },
                    { toast(it.message ?: "Can't read that file") },
                )
            }
        }
    }

    private fun confirmAdd(l: Loaded.Ok, name: String, bytes: ByteArray, info: PluginInfo) {
        val replaces = l.plugins.any { it.second.name == name }
        val what = info.name + (info.version?.let { " $it" } ?: "")
        val message = "$what\nFile: $name (${WorkFiles.human(bytes.size.toLong())})" +
            (info.description?.let { "\n\n$it" } ?: "") +
            (if (replaces) "\n\nA plugin file with this name is already there and is replaced." else "") +
            "\n\nIt runs inside Discord with full access to your account from Discord's next start."
        AlertDialog.Builder(this).setTitle(if (replaces) "Replace plugin?" else "Add plugin?")
            .setMessage(message)
            .setPositiveButton(if (replaces) "Replace" else "Add") { _, _ ->
                Io.executor.execute {
                    val error = runCatching {
                        val dir = l.docs.pluginsDir(l.home)
                        l.docs.writeFile(dir, name, "application/javascript", bytes)
                    }.exceptionOrNull()
                    onUi {
                        toast(if (error == null) "Added $name. Restart Discord to load it." else "Couldn't add the plugin: ${error.message}")
                        reload()
                    }
                }
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun confirmDelete(l: Loaded.Ok, info: PluginInfo, child: FushichoDocs.Child) {
        confirm("Delete ${info.name}?", "${child.name} is deleted from Discord's plugins folder. Its settings stay in " +
            "config.json. It stops running the next time Discord starts.", ok = "Delete") {
            Io.executor.execute {
                val error = runCatching { l.docs.delete(child.id) }.exceptionOrNull()
                onUi {
                    if (error != null) toast("Couldn't delete it: ${error.message}")
                    reload()
                }
            }
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val uri = data?.data
        if (resultCode != RESULT_OK || uri == null) return
        when (requestCode) {
            REQUEST_TREE -> onTreePicked(uri, data.flags)
            REQUEST_PLUGIN -> onPluginPicked(uri)
        }
    }

    companion object {
        private const val REQUEST_TREE = 1
        private const val REQUEST_PLUGIN = 2
        private const val KEY_TARGET = "target"
        private const val MAX_CONFIG = 2L * 1024 * 1024
    }
}
