// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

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
import dev.fushicho.manager.core.Tone
import dev.fushicho.manager.core.WorkFiles
import dev.fushicho.manager.ui.ButtonStyle
import dev.fushicho.manager.ui.CardTone
import dev.fushicho.manager.ui.Icon
import dev.fushicho.manager.ui.ScreenActivity
import dev.fushicho.manager.ui.Space
import dev.fushicho.manager.ui.Tab
import dev.fushicho.manager.ui.TopAction
import dev.fushicho.manager.ui.Type

/**
 * Fushicho's plugins and safe mode in a patched Discord, without root. Works through Discord's
 * documents provider, which is only there when Discord was patched with files access: the user
 * grants Discord's folder once (ACTION_OPEN_DOCUMENT_TREE, kept with a persistable permission),
 * then the manager lists the `.js` files in `files/fushicho/plugins`, adds and deletes plugins, and switches
 * `safeMode` in `files/fushicho/config.json` (only that value changes, see [ConfigJson]).
 */
class PluginsActivity : ScreenActivity() {
    override val tab = Tab.PLUGINS
    private lateinit var content: LinearLayout
    private var apps: List<InstalledApp> = emptyList()
    private var target: String? = null

    /** What was read from the granted folder (null while loading). */
    private var loaded: Loaded? = null

    /** The installed Discords were read at least once by this instance (see [reload]). */
    private var readOnce = false

    /**
     * A picker result that came back before this instance had read anything (it was recreated, for
     * example rotated, while the picker was open): handled once [reload] is done.
     */
    private var pendingResult: (() -> Unit)? = null

    private sealed class Loaded {
        class Ok(val docs: FushichoDocs, val home: FushichoDocs.Home, val plugins: List<Pair<PluginInfo, FushichoDocs.Child>>,
            val safeMode: Boolean?, val configProblem: String?) : Loaded()
        class Failed(val message: String, val repick: Boolean) : Loaded()
        object NoGrant : Loaded()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val column = setScreen("Plugins", back = false, actions = listOf(TopAction(Icon.UPDATE, "Refresh") { reload() }))
        ui.body(column, "Plugins are JavaScript files that Fushicho runs inside Discord. Changes apply the next time Discord " +
            "starts; close Discord first (swipe it away from recent apps).", secondary = true, top = 0)
        content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(Space.L), 0, 0)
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
                readOnce = true
                render()
                pendingResult?.let { pendingResult = null; it() }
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
            dialog().icon(Icon.FOLDER, CardTone.WARNING).title("That isn't Discord's folder")
                .message("In the picker, open the side menu (☰) and choose the patched Discord, then tap \"Use this folder\".")
                .button("Cancel")
                .button("Try again", ButtonStyle.PRIMARY) { target?.let(::chooseFolder) }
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
            ui.empty(content, Icon.PLUGINS, "No patched Discord", "Install Fushicho from the Home tab first. Plugins are " +
                "managed here once Discord is patched with \"Show Discord's files in the Files app\" on.",
                ui.button("Go to Home", ButtonStyle.TONAL, Icon.HOME) { openTab(Tab.HOME) })
            return
        }
        if (apps.size > 1) {
            val c = ui.card(content, CardTone.OUTLINED, paddingDp = 0)
            ui.row(c, Icon.SETTINGS, HomeCards.title(app.info.packageName, app.separate, app.label),
                "${app.info.packageName} · tap to choose another", ui.icon(Icon.CHEVRON_DOWN, ui.c.onSurfaceVariant, 20)) { chooseTarget() }
                .view.contentDescription = "Discord: ${HomeCards.title(app.info.packageName, app.separate, app.label)}. Choose another"
        }
        if (!app.filesAccess) {
            ui.banner(content, Tone.WARNING, "Files access is off", "The manager reaches Fushicho's folder through Discord's own " +
                "files entry, which is only there when Discord was patched with \"Show Discord's files in the Files app\".\n\n" +
                "To turn it on: on the Home tab, tap Patch again (or Update loader), switch on \"Show Discord's files in the " +
                "Files app\" on the Patch options screen and install. Discord is updated in place, so you stay logged in.",
                ui.button("Go to Home", ButtonStyle.TONAL, Icon.HOME) { openTab(Tab.HOME) })
            return
        }
        when (val l = loaded) {
            null -> {
                val c = ui.card(content)
                ui.body(c, "Reading Discord's folder…", secondary = true, top = 0)
                ui.add(c, ui.progress().apply { isIndeterminate = true }, top = Space.M)
            }
            Loaded.NoGrant -> {
                val c = ui.card(content, CardTone.PRIMARY)
                val head = LinearLayout(this).apply {
                    orientation = LinearLayout.HORIZONTAL
                    gravity = Gravity.CENTER_VERTICAL
                }
                head.addView(ui.iconBadge(Icon.FOLDER, ui.c.primary, ui.c.onPrimary).apply { contentDescription = null },
                    LinearLayout.LayoutParams(dp(40), dp(40)).apply { marginEnd = dp(Space.M) })
                head.addView(ui.text("Allow access to Discord's folder", Type.TITLE, ui.c.onPrimaryContainer),
                    LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                c.addView(head)
                ui.body(c, "Android's folder picker opens on the patched Discord's folder. Tap \"Use this folder\" and then " +
                    "\"Allow\". If it opens somewhere else, open the side menu (☰) and choose Discord.\n\nThe manager " +
                    "only uses files/fushicho in it (plugins and config.json). You can take the access back here at any time.",
                    top = Space.S).setTextColor(ui.c.onPrimaryContainer)
                ui.buttons(c, ui.button("Choose folder", ButtonStyle.PRIMARY, Icon.FOLDER) { chooseFolder(app.info.packageName) })
            }
            is Loaded.Failed -> {
                ui.banner(content, Tone.ERROR, "Can't open Fushicho's folder", l.message,
                    if (l.repick) ui.button("Choose folder", ButtonStyle.PRIMARY, Icon.FOLDER) { chooseFolder(app.info.packageName) }
                    else ui.button("Try again", ButtonStyle.PRIMARY, Icon.UPDATE) { reload() })
                ui.buttons(content, ui.button("Open Discord", ButtonStyle.OUTLINED, Icon.OPEN) { openDiscord(app.info.packageName) }, top = 0)
            }
            is Loaded.Ok -> renderLoaded(app, l)
        }
    }

    private fun renderLoaded(app: InstalledApp, l: Loaded.Ok) {
        if (l.safeMode != null || l.configProblem != null) {
            val c = ui.card(content, if (l.safeMode == true) CardTone.WARNING else CardTone.SURFACE, paddingDp = 0)
            if (l.safeMode != null) {
                ui.switchRow(c, Icon.SHIELD, "Safe mode", "Starts Discord without plugins and JavaScript tweaks, to get past a " +
                    "plugin that breaks it. Fushicho's settings stay reachable.", l.safeMode) { box, on -> setSafeMode(l, on, box) }
            }
            l.configProblem?.let { problem ->
                val t = ui.body(c, problem, top = 0)
                t.setTextColor(ui.c.error)
                t.setPadding(dp(Space.L), dp(Space.M), dp(Space.L), dp(Space.M))
            }
        }

        ui.section(content, "Installed plugins (${l.plugins.size})")
        if (l.plugins.isEmpty()) {
            val c = ui.card(content, CardTone.OUTLINED)
            ui.empty(c, Icon.CODE, "No plugins yet", "Add a .js plugin file to run it inside Discord.")
        } else {
            val list = ui.card(content, paddingDp = 0)
            l.plugins.forEachIndexed { i, (info, child) ->
                if (i > 0) ui.divider(list, insetStartDp = 72)
                val size = if (child.size >= 0) " · ${WorkFiles.human(child.size)}" else ""
                val r = ui.row(list, Icon.CODE, info.name, listOfNotNull(info.description, child.name + size).joinToString("\n"),
                    ui.iconButton(Icon.DELETE, "Delete ${info.name}", ui.c.error) { confirmDelete(l, info, child) },
                    iconColor = ui.c.primary)
                info.version?.let { v ->
                    r.texts.addView(ui.chip(v, Tone.NEUTRAL), 1, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT,
                        ViewGroup.LayoutParams.WRAP_CONTENT).apply { topMargin = dp(Space.XS); bottomMargin = dp(Space.XS) })
                }
            }
        }
        ui.buttons(content,
            ui.button("Add plugin", ButtonStyle.PRIMARY, Icon.ADD, ::warnThenPick),
            ui.button("Open Discord", ButtonStyle.OUTLINED, Icon.OPEN) { openDiscord(app.info.packageName) }, top = 0)

        ui.section(content, "Folder access")
        val c = ui.card(content, paddingDp = 0)
        ui.row(c, Icon.FOLDER, "Remove folder access", "The manager forgets Discord's folder. Plugins stay where they are.",
            iconColor = ui.c.error) {
            confirm("Remove folder access?", "The manager forgets Discord's folder. Plugins stay where they are.",
                ok = "Remove", danger = true, icon = Icon.FOLDER) {
                forget(app.info.packageName)
            }
        }
    }

    private fun chooseTarget() {
        dialog().title("Which Discord?")
            .items(apps.map { HomeCards.title(it.info.packageName, it.separate, it.label) to it.info.packageName }) { which ->
                target = apps[which].info.packageName
                loaded = null
                render()
                reload()
            }
            .button("Cancel")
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
        dialog().icon(Icon.WARNING, CardTone.WARNING).title("Add a plugin")
            .message("Plugins are not sandboxed: a plugin runs inside Discord with full access to your account, " +
                "including your login token and your messages. Only add plugins you have read, or that come from someone " +
                "you trust.\n\nPick a .js file.")
            .button("Cancel")
            .button("Choose file", ButtonStyle.PRIMARY) {
                val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*")
                try {
                    startActivityForResult(intent, REQUEST_PLUGIN)
                } catch (e: ActivityNotFoundException) {
                    toast("No file picker is available on this phone.")
                }
            }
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
        dialog().icon(Icon.CODE).title(if (replaces) "Replace plugin?" else "Add plugin?")
            .message(message)
            .button("Cancel")
            .button(if (replaces) "Replace" else "Add", ButtonStyle.PRIMARY) {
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
            .show()
    }

    private fun confirmDelete(l: Loaded.Ok, info: PluginInfo, child: FushichoDocs.Child) {
        confirm("Delete ${info.name}?", "${child.name} is deleted from Discord's plugins folder. Its settings stay in " +
            "config.json. It stops running the next time Discord starts.", ok = "Delete", danger = true, icon = Icon.DELETE) {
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
        val handle: () -> Unit = when (requestCode) {
            REQUEST_TREE -> { val flags = data.flags; { onTreePicked(uri, flags) } }
            REQUEST_PLUGIN -> { { onPluginPicked(uri) } }
            else -> return
        }
        if (readOnce) handle() else pendingResult = handle
    }

    companion object {
        private const val REQUEST_TREE = 1
        private const val REQUEST_PLUGIN = 2
        private const val KEY_TARGET = "target"
        private const val MAX_CONFIG = 2L * 1024 * 1024
    }
}
