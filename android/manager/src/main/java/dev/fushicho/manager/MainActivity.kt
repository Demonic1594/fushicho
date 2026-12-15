// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.util.TypedValue
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import dev.fushicho.manager.core.DiscordState
import dev.fushicho.manager.core.Fushicho
import dev.fushicho.manager.core.InstallPlans
import dev.fushicho.manager.core.InstallStatus
import dev.fushicho.manager.core.LSPatchLayout
import dev.fushicho.manager.core.LoaderUpdate
import dev.fushicho.manager.core.ResumeInstall
import dev.fushicho.manager.core.Versions
import java.io.File
import java.util.concurrent.Executors

/**
 * The whole manager UI: plain framework views (no AndroidX), one screen.
 *
 * Flow: patch (background) -> uninstall the differently-signed Discord if needed (system dialog)
 * -> install the patched APKs in one session (system dialog) -> done.
 */
class MainActivity : Activity() {

    private val main = Handler(Looper.getMainLooper())
    private lateinit var statusText: TextView
    private lateinit var progressText: TextView
    private lateinit var progressBar: ProgressBar
    private lateinit var logText: TextView
    private lateinit var sigBypass: CheckBox
    private lateinit var filesAccess: CheckBox
    private lateinit var installButton: Button
    private lateinit var filesButton: Button
    private lateinit var pendingButton: Button
    private lateinit var openButton: Button
    private lateinit var uninstallButton: Button
    private val workspace by lazy { Workspace(this) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        awaitingInstallPermission = savedInstanceState?.getBoolean(KEY_AWAITING_PERMISSION) ?: false
        setContentView(buildUi())
        State.listener = { main.post(::renderProgress) }
        handleResult(intent)
    }

    override fun onDestroy() {
        State.listener = null
        super.onDestroy()
    }

    override fun onResume() {
        super.onResume()
        refreshStatus()
        if (awaitingInstallPermission) {
            awaitingInstallPermission = false
            val resume = ResumeInstall.shouldContinue(
                awaitingPermission = true,
                canInstall = packageManager.canRequestPackageInstalls(),
                hasPending = Pending.load(this) != null,
                busy = State.busy,
            )
            if (resume) continueInstall()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(KEY_AWAITING_PERMISSION, awaitingInstallPermission)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleResult(intent)
    }

    // ---------------------------------------------------------------- actions

    private fun startFromInstalled() {
        if (State.busy) return
        if (Pending.load(this) != null) {
            // The last run already patched Discord and is only waiting to be installed. Patching
            // again would redo the same work, so offer the ready copy first.
            AlertDialog.Builder(this).setTitle("Patched Discord is ready")
                .setMessage("The last run already made a patched Discord that isn't installed yet. Install that one, " +
                    "or patch again (for example after changing the options above)?")
                .setPositiveButton("Install it") { _, _ -> continueInstall() }
                .setNeutralButton("Patch again") { _, _ -> confirmPatchFromInstalled() }
                .setNegativeButton(android.R.string.cancel, null)
                .show()
            return
        }
        confirmPatchFromInstalled()
    }

    private fun confirmPatchFromInstalled() {
        val found = DiscordInfo.find(packageManager, workspace.scratch)
        val state = InstallPlans.state(found?.summary, currentKeySha())
        val message = when (state) {
            DiscordState.NOT_INSTALLED ->
                return toast("Install Discord from the Play Store first, or use \"Use APK files\".")
            DiscordState.FUSHICHO_OURS ->
                "Discord will be re-patched with the loader in this manager and updated in place. Your login and data stay."
            DiscordState.OFFICIAL ->
                "The manager makes a patched copy of the Discord installed on this phone.\n\n" +
                    "Android can only replace an app with one signed by the same key, so the official Discord " +
                    "has to be uninstalled before the patched one is installed. You will be logged out and " +
                    "Discord's local data (cache, drafts, settings on this phone) is deleted. Turn off Play Store " +
                    "auto-update for Discord afterwards."
            DiscordState.FUSHICHO_OTHER_KEY, DiscordState.OTHER_PATCH ->
                "This Discord was patched with a different key (or by another mod). The original APKs inside " +
                    "it are re-patched, but the installed app must be uninstalled first, which logs you out and " +
                    "deletes its local data."
        }
        confirm("Install Fushicho", message + TOS_NOTE) { runJob { it.fromInstalled(options()) } }
    }

    private fun pickFiles() {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("*/*")
            .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        try {
            startActivityForResult(intent, REQUEST_PICK)
        } catch (e: ActivityNotFoundException) {
            toast("No file picker is available on this phone.")
        }
    }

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
        if (requestCode == REQUEST_LOG) {
            if (resultCode == RESULT_OK) data?.data?.let(::shareLog)
            return
        }
        if (requestCode != REQUEST_PICK || resultCode != RESULT_OK || data == null) return
        val uris = buildList {
            data.clipData?.let { clip -> for (i in 0 until clip.itemCount) add(clip.getItemAt(i).uri) }
            if (isEmpty()) data.data?.let(::add)
        }
        confirm("Patch selected files", "Patch ${uris.size} selected file(s) and install them as Discord?\n\n" +
            "The manager only checks the package name, not that the files are genuine Discord. Use APK files " +
            "from a source you trust." + TOS_NOTE) {
            runJob { it.fromUris(uris, options()) }
        }
    }

    private fun runJob(block: (PatchJob) -> PatchResult) {
        if (State.busy) return
        State.begin()
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        val job = PatchJob(applicationContext, State::log) { label, percent -> State.progress(label, percent) }
        EXECUTOR.execute {
            try {
                val result = block(job)
                Pending.save(this, result)
                State.end("Patched. Next: install.")
                main.post { continueInstall() }
            } catch (e: UserFacingException) {
                State.end(e.message ?: "Failed")
            } catch (e: Throwable) {
                Log.e(TAG, "Patching failed", e)
                State.log(Log.getStackTraceString(e))
                State.end("Patching failed: ${e.message ?: e.javaClass.simpleName}. Copy the log when reporting this.")
            } finally {
                main.post {
                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                    refreshStatus()
                }
            }
        }
    }

    /** Uninstalls first if needed, then installs the pending patched APKs. */
    private fun continueInstall() {
        val pending = Pending.load(this) ?: return toast("Nothing to install. Patch first.")
        if (!packageManager.canRequestPackageInstalls()) {
            confirm("Allow installing apps", "Android needs your permission for this manager to install apps. " +
                "Turn on \"Allow from this source\" and come back. The install then continues by itself.") {
                awaitingInstallPermission = true
                startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
            }
            return
        }
        // Read on the main thread on purpose: this runs once per tap and must see the current state.
        val found = DiscordInfo.findPackage(packageManager, pending.packageName, workspace.scratch)
        val plan = InstallPlans.forFileSource(found?.summary, currentKeySha())
        if (plan.needsUninstall) {
            confirm("Uninstall ${pending.packageName}", "The installed Discord is signed with a different key and must " +
                "be uninstalled first. This deletes its data on this phone and logs you out. Continue?") {
                State.log("Uninstalling ${pending.packageName}")
                runCatching { PackageOps.uninstall(this, pending.packageName, thenInstall = true) }
                    .onFailure { State.end("Couldn't start uninstall: ${it.message}") }
            }
        } else {
            install(pending)
        }
    }

    private fun install(pending: Pending) {
        if (State.busy) return
        State.begin()
        State.progress("Installing ${pending.outputs.size} APK file(s)", -1)
        EXECUTOR.execute {
            try {
                PackageOps.install(applicationContext, pending.packageName, pending.outputs)
                State.progress("Waiting for Android to install Discord", -1)
            } catch (e: Exception) {
                Log.e(TAG, "Install failed", e)
                State.end("Install failed: ${e.message}")
            }
        }
    }

    private fun handleResult(intent: Intent?) {
        val action = intent?.action ?: return
        if (action != PackageOps.ACTION_INSTALL_RESULT && action != PackageOps.ACTION_UNINSTALL_RESULT) return
        setIntent(Intent(this, MainActivity::class.java)) // don't handle again after rotation/recreation
        // This activity is exported: anything can send it these actions. Only results of our own
        // requests (non-exported alias + nonce) are acted on; see PackageOps and ResultGuard.
        if (!PackageOps.isOurResult(this, intent)) {
            Log.w(TAG, "Ignored an install/uninstall result this manager didn't request")
            return
        }
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, InstallStatus.FAILURE)
        val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)
        if (status == InstallStatus.PENDING_USER_ACTION) {
            val confirmation = PackageOps.confirmationIntent(intent)?.let { PackageOps.trustedConfirmation(packageManager, it) }
            if (confirmation == null) {
                State.end("Android didn't show a confirmation from the system package installer. Try again.")
            } else {
                try {
                    startActivity(confirmation)
                } catch (e: ActivityNotFoundException) {
                    State.end("Couldn't open Android's confirmation: ${e.message}")
                }
            }
            return
        }
        val uninstall = action == PackageOps.ACTION_UNINSTALL_RESULT
        val thenInstall = intent.getBooleanExtra(PackageOps.EXTRA_THEN_INSTALL, false)
        State.log("${if (uninstall) "Uninstall" else "Install"} result: $status ${message.orEmpty()}")
        when {
            uninstall && status == InstallStatus.SUCCESS && thenInstall -> {
                State.end("Uninstalled. Installing patched Discord…")
                Pending.load(this)?.let(::install)
            }
            uninstall && status == InstallStatus.SUCCESS -> State.end("Discord was uninstalled.")
            uninstall && !thenInstall -> State.end(InstallStatus.describe(status, message))
            uninstall -> State.end(
                "Discord was not uninstalled (${InstallStatus.describe(status, message)}). The patched app is ready: " +
                    "tap \"Install patched Discord\" when you want to continue."
            )
            status == InstallStatus.SUCCESS -> {
                Pending.clear(this)
                workspace.clear()
                State.end("Fushicho is installed. Open Discord and log in. Turn off Play Store auto-update for Discord.")
            }
            else -> State.end(InstallStatus.describe(status, message))
        }
        refreshStatus()
    }

    private fun uninstallDiscord() {
        val found = DiscordInfo.find(packageManager, workspace.scratch) ?: return toast("Discord isn't installed.")
        confirm("Uninstall Discord", "Uninstall ${found.summary.packageName}? Its data on this phone is deleted. " +
            "Afterwards you can install the official app from the Play Store.") {
            runCatching { PackageOps.uninstall(this, found.summary.packageName, thenInstall = false) }
                .onFailure { toast("Couldn't start uninstall: ${it.message}") }
        }
    }

    private fun openDiscord() {
        val pkg = DiscordInfo.find(packageManager, workspace.scratch)?.summary?.packageName ?: return
        packageManager.getLaunchIntentForPackage(pkg)?.let(::startActivity) ?: toast("Can't open $pkg")
    }

    private fun openPlayStore() {
        val pkg = Fushicho.DISCORD_PACKAGES.first()
        try {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$pkg")))
        } catch (e: ActivityNotFoundException) {
            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$pkg")))
        }
    }

    private fun copyLog() {
        val clipboard = getSystemService(ClipboardManager::class.java) ?: return toast("Clipboard unavailable")
        clipboard.setPrimaryClip(ClipData.newPlainText("Fushicho Manager log", State.logText()))
        toast("Log copied")
    }

    private fun showAbout() {
        val license = runCatching { assets.open(Fushicho.LICENSE_ASSET).bufferedReader().use { it.readText() } }
            .getOrDefault("GNU General Public License v3.0: https://www.gnu.org/licenses/gpl-3.0.txt")
        val text = TextView(this).apply {
            setPadding(dp(20), dp(12), dp(20), dp(12))
            setTextIsSelectable(true)
            this.text = "Fushicho Manager ${appVersion()}\n\n" +
                "Free software under the GNU General Public License v3.0 or later. It includes LSPatch " +
                "(github.com/JingMatrix/LSPatch, GPL-3.0). There is NO WARRANTY, to the extent permitted by law.\n\n" +
                "Source code: https://github.com/Demonic1594/fushicho\n\n" +
                "Fushicho is not affiliated with Discord. Client mods break Discord's Terms of Service; " +
                "accounts can be banned. Use at your own risk.\n\n" + license
        }
        AlertDialog.Builder(this).setTitle("About").setView(ScrollView(this).apply { addView(text) })
            .setPositiveButton(android.R.string.ok, null).show()
    }

    // ---------------------------------------------------------------- rendering

    /** Discord's state, read off the main thread (it opens APK files and the keystore). */
    private class Snapshot(val found: FoundDiscord?, val state: DiscordState, val bundledLoader: String?, val pending: Boolean)

    private var snapshot: Snapshot? = null

    /** Set while the user is on Android's "install unknown apps" screen for this manager. */
    private var awaitingInstallPermission = false

    private fun refreshStatus() {
        val app = applicationContext
        STATUS_EXECUTOR.execute {
            val found = DiscordInfo.find(app.packageManager, workspace.scratch)
            val snap = Snapshot(
                found,
                InstallPlans.state(found?.summary, currentKeySha()),
                runCatching { LoaderInfo.bundledVersion(app) }.getOrNull(),
                Pending.load(app) != null,
            )
            main.post {
                snapshot = snap
                renderStatus()
            }
        }
    }

    private fun renderStatus() {
        if (!::statusText.isInitialized) return
        val snap = snapshot ?: return
        val d = snap.found?.summary
        val discordLine = when (snap.state) {
            DiscordState.NOT_INSTALLED -> "Discord: not installed"
            DiscordState.OFFICIAL -> "Discord: ${d?.versionName} (official)"
            DiscordState.FUSHICHO_OURS -> "Discord: ${d?.versionName} with Fushicho loader ${d?.embeddedLoaderVersion}"
            DiscordState.FUSHICHO_OTHER_KEY -> "Discord: ${d?.versionName} with Fushicho, signed with another key"
            DiscordState.OTHER_PATCH -> "Discord: ${d?.versionName} patched by another mod"
        }
        val update = Versions.loaderUpdate(d?.embeddedLoaderVersion, snap.bundledLoader)
        val loaderLine = "Loader in this manager: ${snap.bundledLoader ?: "missing"}" + when (update) {
            LoaderUpdate.UPDATE_AVAILABLE -> "  (update available)"
            LoaderUpdate.INSTALLED_IS_NEWER -> "  (Discord has a newer loader)"
            else -> ""
        }
        statusText.text = "$discordLine\n$loaderLine"
        installButton.text = if (snap.state == DiscordState.FUSHICHO_OURS) "Update loader" else "Install Fushicho"
        renderProgress()
    }

    /** Cheap: called for every log line. */
    private fun renderProgress() {
        if (!::statusText.isInitialized) return
        val snap = snapshot
        val busy = State.busy
        installButton.isEnabled = !busy && snap != null && snap.state != DiscordState.NOT_INSTALLED
        filesButton.isEnabled = !busy
        sigBypass.isEnabled = !busy
        filesAccess.isEnabled = !busy
        pendingButton.visibility = if (snap?.pending == true) View.VISIBLE else View.GONE
        pendingButton.isEnabled = !busy
        openButton.visibility = if (snap?.found != null) View.VISIBLE else View.GONE
        uninstallButton.visibility =
            if (snap?.found != null && snap.state != DiscordState.OFFICIAL) View.VISIBLE else View.GONE
        uninstallButton.isEnabled = !busy
        progressText.text = State.status
        progressBar.visibility = if (busy) View.VISIBLE else View.GONE
        progressBar.isIndeterminate = State.percent < 0
        if (State.percent >= 0) progressBar.progress = State.percent
        logText.text = State.logText()
    }

    private fun buildUi(): View {
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(24), dp(20), dp(24))
        }
        column.addView(TextView(this).apply {
            text = "Fushicho Manager"
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 26f)
            typeface = Typeface.DEFAULT_BOLD
        })
        column.addView(TextView(this).apply {
            text = "Installs Fushicho into Discord on phones without root. Rooted phones: use the loader module in LSPosed/Vector instead."
            setPadding(0, dp(4), 0, dp(16))
        })
        statusText = TextView(this).apply { setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f) }
        column.addView(statusText)

        installButton = button("Install Fushicho", ::startFromInstalled)
        filesButton = button("Use APK files…", ::pickFiles)
        pendingButton = button("Install patched Discord", ::continueInstall)
        openButton = button("Open Discord", ::openDiscord)
        uninstallButton = button("Uninstall Discord", ::uninstallDiscord)
        val prefs = getSharedPreferences("options", MODE_PRIVATE)
        sigBypass = CheckBox(this).apply {
            text = "Signature spoofing (recommended)"
            isChecked = prefs.getBoolean("sigBypass", true)
            setOnCheckedChangeListener { _, checked -> prefs.edit().putBoolean("sigBypass", checked).apply() }
        }
        filesAccess = CheckBox(this).apply {
            text = "Show Discord's files in the Files app (to add plugins without root)"
            isChecked = prefs.getBoolean("filesAccess", false)
            setOnCheckedChangeListener { box, checked ->
                prefs.edit().putBoolean("filesAccess", checked).apply()
                if (!checked) return@setOnCheckedChangeListener
                AlertDialog.Builder(this@MainActivity).setTitle("Files access")
                    .setMessage("The patched Discord will show its private folder (including your login data) in the " +
                        "system Files app. The folder becomes readable AND writable by anyone who can unlock this phone " +
                        "and by any app you grant it to. Anything written to files/fushicho/plugins runs inside Discord " +
                        "with full access to your account. Only turn this on if you need to add plugins or edit config.json.")
                    .setPositiveButton("Turn on", null)
                    .setNegativeButton(android.R.string.cancel) { _, _ -> box.isChecked = false }
                    .setOnCancelListener { box.isChecked = false }
                    .show()
            }
        }
        listOf(installButton, filesButton, pendingButton, sigBypass, filesAccess, openButton, uninstallButton,
            button("Get official Discord", ::openPlayStore),
            button("Copy log", ::copyLog),
            button("Share a Fushicho log from Discord…", ::pickLogToShare),
            button("About & license", ::showAbout)).forEach(column::addView)

        progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply { max = 100 }
        progressText = TextView(this).apply { setPadding(0, dp(12), 0, dp(4)) }
        column.addView(progressText)
        column.addView(progressBar)
        logText = TextView(this).apply {
            typeface = Typeface.MONOSPACE
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTextIsSelectable(true)
            setPadding(0, dp(12), 0, 0)
        }
        column.addView(logText)
        return ScrollView(this).apply { addView(column) }
    }

    private fun button(label: String, onClick: () -> Unit) = Button(this).apply {
        text = label
        isAllCaps = false
        setOnClickListener { onClick() }
    }

    // ---------------------------------------------------------------- helpers

    private fun options() = PatchOptions(
        sigBypassLevel = if (sigBypass.isChecked) LSPatchLayout.DEFAULT_SIG_BYPASS else 0,
        filesAccess = filesAccess.isChecked,
    )

    private fun currentKeySha(): String? = runCatching {
        val file = File(workspace.keys, "signing.keystore")
        if (file.isFile) dev.fushicho.manager.core.SigningKey.loadOrCreate(file).certificateSha256() else null
    }.getOrNull()

    private fun appVersion(): String = runCatching {
        @Suppress("DEPRECATION")
        packageManager.getPackageInfo(packageName, 0).versionName
    }.getOrNull().orEmpty()

    private fun confirm(title: String, message: String, onOk: () -> Unit) {
        AlertDialog.Builder(this).setTitle(title).setMessage(message)
            .setPositiveButton("Continue") { _, _ -> onOk() }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    companion object {
        private const val TAG = "FushichoManager"
        private const val REQUEST_PICK = 1
        private const val REQUEST_LOG = 2
        private const val KEY_AWAITING_PERMISSION = "awaitingInstallPermission"
        private val EXECUTOR = Executors.newSingleThreadExecutor()
        private val STATUS_EXECUTOR = Executors.newSingleThreadExecutor()
        private const val TOS_NOTE = "\n\nClient mods break Discord's Terms of Service; accounts can be banned."
    }
}

/** Process-wide job state, so a recreated activity sees the running job and its log. */
object State {
    @Volatile var busy = false
        private set
    @Volatile var status = ""
        private set
    @Volatile var percent = -1
        private set
    @Volatile var listener: (() -> Unit)? = null
    private val lines = ArrayDeque<String>()

    fun begin() {
        busy = true
        percent = -1
        status = "Working…"
        notifyChanged()
    }

    fun progress(label: String, value: Int) {
        status = label
        percent = value
        notifyChanged()
    }

    fun end(message: String) {
        busy = false
        status = message
        percent = -1
        log(message)
    }

    fun log(line: String) {
        Log.i("FushichoManager", line)
        synchronized(lines) {
            lines.addLast(line)
            while (lines.size > MAX_LINES) lines.removeFirst()
        }
        notifyChanged()
    }

    fun logText(): String = synchronized(lines) { lines.joinToString("\n") }

    private fun notifyChanged() = listener?.invoke() ?: Unit

    private const val MAX_LINES = 400
}

/** The patched APKs waiting to be installed; survives process death (stored in SharedPreferences). */
data class Pending(val packageName: String, val outputs: List<File>) {
    companion object {
        private const val PREFS = "pending"

        fun save(context: Context, result: PatchResult) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                .putString("package", result.packageName)
                .putString("outputs", result.outputs.joinToString("\n") { it.path })
                .apply()
        }

        fun load(context: Context): Pending? {
            val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            val pkg = prefs.getString("package", null) ?: return null
            val files = prefs.getString("outputs", null)?.split("\n")?.filter { it.isNotEmpty() }?.map(::File).orEmpty()
            if (files.isEmpty() || files.any { !it.isFile }) return null
            return Pending(pkg, files)
        }

        fun clear(context: Context) {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().commit()
        }
    }
}

object LoaderInfo {
    @Volatile private var cached: Pair<Long, String?>? = null

    /** Version of the loader APK in the assets (cached until the manager is updated). */
    fun bundledVersion(context: Context): String? {
        @Suppress("DEPRECATION")
        val stamp = context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime
        cached?.let { (s, v) -> if (s == stamp) return v }
        val tmp = File(context.cacheDir, "bundled-loader.apk")
        val version = try {
            context.assets.open(Fushicho.LOADER_ASSET).use { input -> tmp.outputStream().use { input.copyTo(it) } }
            DiscordInfo.archiveVersion(context.packageManager, tmp)
        } catch (e: Exception) {
            null
        } finally {
            tmp.delete()
        }
        cached = stamp to version
        return version
    }
}
