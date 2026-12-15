// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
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
import dev.fushicho.manager.core.BackgroundRules
import dev.fushicho.manager.core.DiscordState
import dev.fushicho.manager.core.Fushicho
import dev.fushicho.manager.core.InstallLogFormat
import dev.fushicho.manager.core.InstallLogStore
import dev.fushicho.manager.core.InstallPlans
import dev.fushicho.manager.core.PatchChoiceKeys
import dev.fushicho.manager.core.PatchChoices
import dev.fushicho.manager.core.InstallStatus
import dev.fushicho.manager.core.LoaderUpdate
import dev.fushicho.manager.core.LogEntry
import dev.fushicho.manager.core.ResumeInstall
import dev.fushicho.manager.core.RunOutcome
import dev.fushicho.manager.core.RunPlans
import dev.fushicho.manager.core.RunSteps
import dev.fushicho.manager.core.ShareText
import dev.fushicho.manager.core.StatusText
import dev.fushicho.manager.core.StepGroup
import dev.fushicho.manager.core.StepId
import dev.fushicho.manager.core.StepState
import dev.fushicho.manager.core.Versions
import dev.fushicho.manager.core.WorkFiles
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
    private lateinit var stepsText: TextView
    private lateinit var logText: TextView
    private lateinit var workFilesText: TextView
    private lateinit var sigBypass: CheckBox
    private lateinit var filesAccess: CheckBox
    private lateinit var installButton: Button
    private lateinit var filesButton: Button
    private lateinit var pendingButton: Button
    private lateinit var openButton: Button
    private lateinit var uninstallButton: Button
    private lateinit var clearWorkButton: Button
    private val workspace by lazy { Workspace(this) }
    private val prefs by lazy { getSharedPreferences("options", MODE_PRIVATE) }
    private val stateListener: () -> Unit = { main.post(::renderProgress) }

    /** Runs once the notification permission question is answered (see [withNotificationPermission]). */
    private var afterNotificationQuestion: (() -> Unit)? = null

    /** Re-renders step times once a second while a step runs. */
    private val ticker = object : Runnable {
        override fun run() {
            renderSteps()
            if (State.busy || State.steps?.isRunning() == true) main.postDelayed(this, 1000)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        awaitingInstallPermission = savedInstanceState?.getBoolean(KEY_AWAITING_PERMISSION) ?: false
        setContentView(buildUi())
        State.addListener(stateListener)
        handleIntent(intent)
    }

    override fun onDestroy() {
        State.removeListener(stateListener)
        main.removeCallbacks(ticker)
        super.onDestroy()
    }

    override fun onStart() {
        super.onStart()
        State.onActivityStarted()
    }

    override fun onStop() {
        State.onActivityStopped()
        super.onStop()
    }

    override fun onResume() {
        super.onResume()
        Notifications.cancelResult(this)
        refreshStatus()
        startTicker()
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
        handleIntent(intent)
    }

    /** Back while patching or installing: keep working in the background instead of closing. */
    @Deprecated("Deprecated in Java")
    @Suppress("DEPRECATION")
    override fun onBackPressed() {
        if (BackgroundRules.backMovesToBackground(State.busy)) {
            moveTaskToBack(true)
            Toast.makeText(applicationContext, "Still working. The notification shows the progress.", Toast.LENGTH_SHORT).show()
            return
        }
        super.onBackPressed()
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != REQUEST_NOTIFICATIONS) return
        if (grantResults.firstOrNull() != PackageManager.PERMISSION_GRANTED) {
            State.log("Notifications are off: the manager still works, but keep it open to see when it is done.")
        }
        val next = afterNotificationQuestion
        afterNotificationQuestion = null
        next?.invoke()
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
        confirm("Install Fushicho", message + TOS_NOTE) {
            runJob("Discord installed on this phone", RunPlans.fromInstalled) { job, opts -> job.fromInstalled(opts) }
        }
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
            "The manager checks that the files are signed with Discord's certificate once it has seen Discord " +
            "installed from the Play Store on this phone. Until then it can't tell, so use APK files from a source " +
            "you trust." + TOS_NOTE) {
            runJob("${uris.size} selected file(s)", RunPlans.fromFiles) { job, opts -> job.fromUris(uris, opts) }
        }
    }

    /** Asks for the notification permission once (Android 13+), then runs [action] whatever the answer. */
    private fun withNotificationPermission(action: () -> Unit) {
        val granted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        if (!BackgroundRules.shouldAskForNotifications(Build.VERSION.SDK_INT, granted, prefs.getBoolean(KEY_ASKED_NOTIFICATIONS, false))) {
            action()
            return
        }
        prefs.edit().putBoolean(KEY_ASKED_NOTIFICATIONS, true).apply()
        afterNotificationQuestion = action
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQUEST_NOTIFICATIONS)
    }

    private fun runJob(source: String, plan: List<StepId>, block: (PatchJob, PatchOptions) -> PatchResult) {
        if (State.busy) return
        val opts = options()
        withNotificationPermission {
            if (State.busy) return@withNotificationPermission
            val steps = RunSteps(plan)
            State.steps = steps
            State.begin()
            WorkService.start(this)
            startTicker()
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            val app = applicationContext
            val job = PatchJob(app, State::log, State::progress, steps) {
                RunRecorder.savePatch(app, RunOutcome.RUNNING)
                State.changed()
            }
            EXECUTOR.execute {
                try {
                    RunRecorder.beginPatch(app, source, opts)
                    val result = block(job, opts)
                    Pending.save(app, result)
                    RunRecorder.savePatch(app, RunOutcome.PATCHED)
                    State.end("Patched. Next: install.", RunOutcome.PATCHED)
                    // In the background, the result notification offers the install instead: Android
                    // doesn't let a background app open the installer's dialog.
                    // Not on a destroyed activity (recreated meanwhile): its dialogs would crash.
                    main.post { if (State.appVisible && !isFinishing && !isDestroyed) continueInstall() }
                } catch (e: UserFacingException) {
                    val message = e.message ?: "Failed"
                    steps.failRunning(message)
                    RunRecorder.savePatch(app, RunOutcome.FAILED, e)
                    State.end(message, RunOutcome.FAILED)
                } catch (e: Throwable) {
                    Log.e(TAG, "Patching failed", e)
                    State.log(Log.getStackTraceString(e))
                    steps.failRunning("${e.javaClass.simpleName}: ${e.message.orEmpty()}")
                    RunRecorder.savePatch(app, RunOutcome.FAILED, e)
                    State.end("Patching failed: ${e.message ?: e.javaClass.simpleName}. Open \"Install logs\" and share the " +
                        "newest one when reporting this.", RunOutcome.FAILED)
                } finally {
                    main.post {
                        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                        refreshStatus()
                    }
                }
            }
        }
    }

    /** Uninstalls first if needed, then installs the pending patched APKs. */
    private fun continueInstall() {
        if (State.busy) return
        val pending = Pending.load(this) ?: return toast("Nothing to install. Patch first.")
        if (!packageManager.canRequestPackageInstalls()) {
            confirm("Allow installing apps", "Android needs your permission for this manager to install apps. " +
                "Turn on \"Allow from this source\" and come back. The install then continues by itself.") {
                awaitingInstallPermission = true
                startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
            }
            return
        }
        withPlayProtectNote {
            withNotificationPermission { startInstall(pending) }
        }
    }

    /**
     * The install half. When this process's last run patched successfully and hasn't started
     * installing yet, it continues that run (same step list and log); otherwise it is a new attempt.
     */
    private fun startInstall(pending: Pending) {
        if (State.busy) return
        val current = State.steps
        val sameRun = current != null && current.state(StepId.PATCH_APKS) == StepState.SUCCESS &&
            current.state(StepId.INSTALL) == StepState.PENDING && current.state(StepId.UNINSTALL_OLD) == StepState.PENDING
        val steps = if (sameRun) current!! else RunSteps(RunPlans.installOnly).also { State.steps = it }
        val app = applicationContext
        EXECUTOR.execute { RunRecorder.beginInstall(app, sameRun, "APK files patched earlier") }
        // Read on the main thread on purpose: this runs once per tap and must see the current state.
        val found = DiscordInfo.findPackage(packageManager, pending.packageName, workspace.scratch)
        val plan = InstallPlans.forFileSource(found?.summary, currentKeySha())
        if (plan.needsUninstall) {
            confirm("Uninstall ${pending.packageName}", "The installed Discord is signed with a different key and must " +
                "be uninstalled first. This deletes its data on this phone and logs you out. Continue?",
                onCancel = {
                    steps.fail(StepId.UNINSTALL_OLD, "You chose not to uninstall it")
                    steps.skip(StepId.INSTALL, "The old Discord is still installed")
                    saveInstallLog(RunOutcome.PATCHED)
                    State.changed()
                }) {
                State.log("Uninstalling ${pending.packageName}")
                steps.start(StepId.UNINSTALL_OLD, "Waiting for you to confirm")
                saveInstallLog(RunOutcome.RUNNING)
                State.changed()
                startTicker()
                runCatching { PackageOps.uninstall(this, pending.packageName, thenInstall = true) }
                    .onFailure {
                        steps.fail(StepId.UNINSTALL_OLD, "Couldn't start: ${it.message}")
                        saveInstallLog(RunOutcome.FAILED)
                        State.end("Couldn't start uninstall: ${it.message}")
                    }
            }
        } else {
            steps.skip(StepId.UNINSTALL_OLD, if (found == null) "Discord isn't installed" else "Not needed: updated in place")
            install(pending)
        }
    }

    private fun install(pending: Pending) {
        if (State.busy) return
        val steps = State.steps?.takeIf { it.state(StepId.INSTALL) == StepState.PENDING } ?: RunSteps(RunPlans.installOnly).also {
            it.skip(StepId.UNINSTALL_OLD)
            State.steps = it
        }
        State.begin()
        steps.start(StepId.INSTALL, "Writing ${pending.outputs.size} APK file(s) to Android's installer")
        State.progress("Installing ${pending.outputs.size} APK file(s)", -1)
        WorkService.start(this)
        startTicker()
        val app = applicationContext
        EXECUTOR.execute {
            try {
                val abandoned = PackageOps.install(app, pending.packageName, pending.outputs)
                if (abandoned > 0) State.log("Removed $abandoned unfinished install session(s) of earlier attempts")
                steps.note(StepId.INSTALL, "Waiting for Android")
                State.progress("Waiting for Android to install Discord", -1)
                RunRecorder.saveInstall(app, RunOutcome.RUNNING)
            } catch (e: Exception) {
                Log.e(TAG, "Install failed", e)
                State.log(Log.getStackTraceString(e))
                steps.fail(StepId.INSTALL, e.message ?: e.javaClass.simpleName)
                RunRecorder.saveInstall(app, RunOutcome.FAILED)
                State.end("Install failed: ${e.message}", RunOutcome.FAILED)
            }
        }
    }

    private fun saveInstallLog(outcome: RunOutcome) {
        val app = applicationContext
        EXECUTOR.execute { RunRecorder.saveInstall(app, outcome) }
    }

    /** Before the first install: Play Protect may warn about an app it hasn't seen. Shown until dismissed for good. */
    private fun withPlayProtectNote(next: () -> Unit) {
        if (!BackgroundRules.shouldShowPlayProtectNote(prefs.getBoolean(KEY_PLAY_PROTECT_DISMISSED, false), playProtectShown)) {
            next()
            return
        }
        playProtectShown = true
        AlertDialog.Builder(this).setTitle("If Play Protect warns")
            .setMessage("Google Play Protect may say the patched Discord is unsafe or block it, because it was signed on " +
                "this phone and Play Protect hasn't seen it before.\n\nIf that happens, tap \"More details\" and then " +
                "\"Install anyway\". The manager doesn't turn Play Protect off.")
            .setPositiveButton("Continue") { _, _ -> next() }
            .setNeutralButton("Don't show again") { _, _ ->
                prefs.edit().putBoolean(KEY_PLAY_PROTECT_DISMISSED, true).apply()
                next()
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    private fun handleIntent(intent: Intent?) {
        val action = intent?.action ?: return
        if (action == Notifications.ACTION_INSTALL_PENDING || action == Notifications.ACTION_OPEN) {
            setIntent(Intent(this, MainActivity::class.java))
            // Only this app's PendingIntents reach the non-exported alias.
            if (intent.component?.className != Notifications.OPEN_ALIAS) return
            if (action == Notifications.ACTION_INSTALL_PENDING && !State.busy) main.post { continueInstall() }
            return
        }
        handleResult(intent)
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
            val failure = if (confirmation == null) {
                "Android didn't show a confirmation from the system package installer. Try again."
            } else {
                try {
                    startActivity(confirmation)
                    State.steps?.let { it.note(StepId.INSTALL, "Waiting for you to confirm"); it.note(StepId.UNINSTALL_OLD, "Waiting for you to confirm") }
                    State.changed()
                    null
                } catch (e: ActivityNotFoundException) {
                    "Couldn't open Android's confirmation: ${e.message}"
                }
            }
            if (failure != null) {
                State.steps?.failRunning(failure)
                saveInstallLog(RunOutcome.FAILED)
                State.end(failure, RunOutcome.FAILED)
            }
            return
        }
        val uninstall = action == PackageOps.ACTION_UNINSTALL_RESULT
        val thenInstall = intent.getBooleanExtra(PackageOps.EXTRA_THEN_INSTALL, false)
        State.log("${if (uninstall) "Uninstall" else "Install"} result: $status ${message.orEmpty()}")
        if (uninstall && !thenInstall) {
            // The separate "Uninstall Discord" button: not part of a run.
            State.end(if (status == InstallStatus.SUCCESS) "Discord was uninstalled." else InstallStatus.describe(status, message))
            refreshStatus()
            return
        }
        val steps = stepsForResult()
        val app = applicationContext
        EXECUTOR.execute { RunRecorder.resumeIfNeeded(app) }
        when {
            uninstall && status == InstallStatus.SUCCESS -> {
                steps.succeed(StepId.UNINSTALL_OLD)
                State.end("Uninstalled. Installing patched Discord…")
                saveInstallLog(RunOutcome.RUNNING)
                val pending = Pending.load(this)
                if (pending != null) install(pending) else {
                    steps.fail(StepId.INSTALL, "The patched APK files are gone. Patch again.")
                    saveInstallLog(RunOutcome.FAILED)
                    State.end("The patched APK files are gone. Patch again.", RunOutcome.FAILED)
                }
            }
            uninstall -> {
                val reason = InstallStatus.describe(status, message)
                steps.fail(StepId.UNINSTALL_OLD, reason)
                steps.skip(StepId.INSTALL, "The old Discord is still installed")
                saveInstallLog(RunOutcome.PATCHED)
                State.end("Discord was not uninstalled ($reason). The patched app is ready: " +
                    "tap \"Install patched Discord\" when you want to continue.")
            }
            status == InstallStatus.SUCCESS -> {
                steps.succeed(StepId.INSTALL)
                Pending.load(this)?.let { SignerStore.setLastPatchConfirmed(this, it.packageName, it.signerConfirmed) }
                Pending.clear(this)
                saveInstallLog(RunOutcome.INSTALLED)
                EXECUTOR.execute { workspace.clear() }
                State.end("Fushicho is installed. Open Discord and log in. Turn off Play Store auto-update for Discord.",
                    RunOutcome.INSTALLED)
            }
            else -> {
                val reason = InstallStatus.describe(status, message)
                steps.fail(StepId.INSTALL, reason)
                val outcome = if (status == InstallStatus.FAILURE_ABORTED) RunOutcome.CANCELLED else RunOutcome.FAILED
                saveInstallLog(outcome)
                State.end(reason, outcome)
            }
        }
        refreshStatus()
    }

    /** The current run's steps, or install-only steps when the result arrived in a restarted process. */
    private fun stepsForResult(): RunSteps {
        State.steps?.takeIf { it.has(StepId.INSTALL) && !it.state(StepId.INSTALL)!!.isFinished }?.let { return it }
        return RunSteps(RunPlans.installOnly).also { State.steps = it }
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

    // ---------------------------------------------------------------- install logs

    private fun showInstallLogs() {
        val app = applicationContext
        STATUS_EXECUTOR.execute {
            val entries = runCatching { RunRecorder.store(app).list() }.getOrDefault(emptyList())
            main.post { if (!isFinishing) showInstallLogList(entries) }
        }
    }

    private fun showInstallLogList(entries: List<LogEntry>) {
        val builder = AlertDialog.Builder(this).setTitle("Install logs")
            .setPositiveButton(android.R.string.ok, null)
        if (entries.isEmpty()) {
            builder.setMessage("No install logs yet. Each patch and install attempt saves one (the newest ${InstallLogStore.KEEP} are kept).")
        } else {
            val labels = entries.map { e ->
                val time = e.started ?: InstallLogFormat.timestamp(e.id)
                "${time.substringBeforeLast(' ')}\n${e.outcome?.label ?: "Unknown"}"
            }.toTypedArray()
            builder.setItems(labels) { _, which -> openInstallLog(entries[which]) }
            builder.setNeutralButton("Delete all") { _, _ ->
                confirm("Delete install logs", "Delete all ${entries.size} saved install log(s)?") {
                    val app = applicationContext
                    STATUS_EXECUTOR.execute {
                        val n = runCatching { RunRecorder.store(app).deleteAll() }.getOrDefault(0)
                        main.post { toast("Deleted $n log(s)") }
                    }
                }
            }
        }
        builder.show()
    }

    private fun openInstallLog(entry: LogEntry) {
        val app = applicationContext
        STATUS_EXECUTOR.execute {
            val text = runCatching { RunRecorder.store(app).read(entry.id) }.getOrNull() ?: "This log can't be read."
            main.post { if (!isFinishing) showInstallLog(entry, text) }
        }
    }

    private fun showInstallLog(entry: LogEntry, text: String) {
        val view = TextView(this).apply {
            typeface = Typeface.MONOSPACE
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTextIsSelectable(true)
            setPadding(dp(16), dp(8), dp(16), dp(8))
            this.text = text
        }
        val title = "Log ${entry.started?.substringBeforeLast(' ') ?: entry.id.toString()}"
        AlertDialog.Builder(this).setTitle(title)
            .setView(ScrollView(this).apply { addView(view) })
            .setPositiveButton("Share") { _, _ -> shareText(title, text) }
            .setNeutralButton("Copy") { _, _ -> copyText("Fushicho install log", text) }
            .setNegativeButton("Close", null)
            .show()
    }

    /** Shares as plain text; capped so the Intent stays well under Android's binder size limit. */
    private fun shareText(subject: String, text: String) {
        val send = Intent(Intent.ACTION_SEND)
            .setType("text/plain")
            .putExtra(Intent.EXTRA_SUBJECT, "Fushicho Manager: $subject")
            .putExtra(Intent.EXTRA_TEXT, ShareText.cap(text))
        try {
            startActivity(Intent.createChooser(send, "Share install log"))
        } catch (e: Exception) {
            toast("Could not share: ${e.message}")
        }
    }

    private fun copyText(label: String, text: String) {
        val clipboard = getSystemService(ClipboardManager::class.java) ?: return toast("Clipboard unavailable")
        clipboard.setPrimaryClip(ClipData.newPlainText(label, ShareText.cap(text)))
        toast("Copied")
    }

    private fun clearWorkFiles() {
        val pending = Pending.load(this) != null
        confirm("Clear work files", "Delete the manager's work files (copies of Discord's APKs)?" +
            (if (pending) " The patched Discord that is waiting to be installed is deleted too." else "") +
            "\n\nThe signing key and the install logs are kept.") {
            val app = applicationContext
            EXECUTOR.execute {
                if (State.busy) return@execute
                Pending.clear(app)
                Workspace(app).clear()
                main.post {
                    toast("Work files deleted")
                    refreshStatus()
                }
            }
        }
    }

    // ---------------------------------------------------------------- rendering

    /** Discord's state, read off the main thread (it opens APK files and the keystore). */
    private class Snapshot(
        val found: FoundDiscord?,
        val state: DiscordState,
        val bundledLoader: String?,
        val pending: Boolean,
        val workBytes: Long,
    )

    private var snapshot: Snapshot? = null

    /** Set while the user is on Android's "install unknown apps" screen for this manager. */
    private var awaitingInstallPermission = false

    /** The Play Protect note was shown in this process (it is shown again later until dismissed for good). */
    private var playProtectShown = false

    private fun refreshStatus() {
        val app = applicationContext
        STATUS_EXECUTOR.execute {
            val found = DiscordInfo.find(app.packageManager, workspace.scratch)
            val state = InstallPlans.state(found?.summary, currentKeySha())
            // An official Discord on the phone teaches the manager Discord's signer (for "Use APK files").
            if (found != null) runCatching { SignerStore.learnFromInstalled(app, found, state) }
            val snap = Snapshot(
                found,
                state,
                runCatching { LoaderInfo.bundledVersion(app) }.getOrNull(),
                Pending.load(app) != null,
                if (State.busy) -1 else WorkFiles.size(listOf(workspace.root, workspace.scratch)),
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
        val update = Versions.loaderUpdate(d?.embeddedLoaderVersion, snap.bundledLoader)
        val loaderLine = "Loader in this manager: ${snap.bundledLoader ?: "missing"}" + when (update) {
            LoaderUpdate.UPDATE_AVAILABLE -> "  (update available)"
            LoaderUpdate.INSTALLED_IS_NEWER -> "  (Discord has a newer loader)"
            else -> ""
        }
        statusText.text = StatusText.discordLine(d) + "\n" + StatusText.stateLine(snap.state, d?.embeddedLoaderVersion) +
            "\n" + loaderLine
        installButton.text = if (snap.state == DiscordState.FUSHICHO_OURS) "Update loader" else "Install Fushicho"
        workFilesText.text = if (snap.workBytes >= 0) "Work files: ${WorkFiles.human(snap.workBytes)}" else ""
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
        clearWorkButton.visibility = if ((snap?.workBytes ?: 0) > 0) View.VISIBLE else View.GONE
        clearWorkButton.isEnabled = !busy
        progressText.text = State.status
        progressBar.visibility = if (busy) View.VISIBLE else View.GONE
        progressBar.isIndeterminate = State.percent < 0
        if (State.percent >= 0) progressBar.progress = State.percent
        renderSteps()
        logText.text = State.logText()
    }

    private fun startTicker() {
        main.removeCallbacks(ticker)
        main.post(ticker)
    }

    /** The run's steps: group headings, a coloured state symbol, the label, the time and a note. */
    private fun renderSteps() {
        if (!::stepsText.isInitialized) return
        val rows = State.steps?.rows()
        if (rows.isNullOrEmpty()) {
            stepsText.visibility = View.GONE
            return
        }
        stepsText.visibility = View.VISIBLE
        val out = SpannableStringBuilder()
        var group: StepGroup? = null
        for (row in rows) {
            if (row.id.group != group) {
                group = row.id.group
                if (out.isNotEmpty()) out.append('\n')
                val start = out.length
                out.append(group.title).append('\n')
                out.setSpan(StyleSpan(Typeface.BOLD), start, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            }
            out.append("  ")
            val symbolStart = out.length
            out.append(row.state.symbol)
            out.setSpan(ForegroundColorSpan(colorFor(row.state)), symbolStart, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            out.append(' ').append(row.label)
            if (row.time != null) out.append("  ").append(row.time)
            if (row.state == StepState.SKIPPED) out.append("  (skipped)")
            out.append('\n')
            row.note?.takeIf { it.isNotBlank() }?.let { note ->
                val noteStart = out.length
                out.append("      ").append(note.replace("\n", "\n      ")).append('\n')
                val color = if (row.state == StepState.ERROR) colorFor(StepState.ERROR) else NOTE_COLOR
                out.setSpan(ForegroundColorSpan(color), noteStart, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            }
        }
        stepsText.text = out
    }

    private fun colorFor(state: StepState): Int = when (state) {
        StepState.SUCCESS -> 0xFF66BB6A.toInt()
        StepState.ERROR -> 0xFFEF5350.toInt()
        StepState.RUNNING -> 0xFF42A5F5.toInt()
        StepState.PENDING, StepState.SKIPPED -> NOTE_COLOR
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
        workFilesText = TextView(this).apply { setPadding(0, dp(4), 0, 0) }
        column.addView(workFilesText)

        installButton = button("Install Fushicho", ::startFromInstalled)
        filesButton = button("Use APK files…", ::pickFiles)
        pendingButton = button("Install patched Discord", ::continueInstall)
        openButton = button("Open Discord", ::openDiscord)
        uninstallButton = button("Uninstall Discord", ::uninstallDiscord)
        clearWorkButton = button("Clear work files", ::clearWorkFiles)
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
            button("Install logs", ::showInstallLogs),
            button("Copy log", ::copyLog),
            button("Share a Fushicho log from Discord…", ::pickLogToShare),
            clearWorkButton,
            button("About & license", ::showAbout)).forEach(column::addView)

        progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply { max = 100 }
        progressText = TextView(this).apply { setPadding(0, dp(12), 0, dp(4)) }
        column.addView(progressText)
        column.addView(progressBar)
        stepsText = TextView(this).apply {
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setTextIsSelectable(true)
            setPadding(0, dp(12), 0, 0)
            visibility = View.GONE
        }
        column.addView(stepsText)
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

    private fun options() = PatchOptions.from(patchChoices())

    /** What the user chose, from the check boxes and the saved choices ([PatchChoiceKeys]). */
    private fun patchChoices(): PatchChoices {
        val saved = getSharedPreferences(PatchChoiceKeys.PREFS, MODE_PRIVATE)
        return PatchChoices(
            sigBypass = sigBypass.isChecked,
            filesAccess = filesAccess.isChecked,
            appName = saved.getString(PatchChoiceKeys.APP_NAME, null),
            besideOfficial = saved.getBoolean(PatchChoiceKeys.BESIDE_OFFICIAL, false),
            separatePackage = saved.getString(PatchChoiceKeys.SEPARATE_PACKAGE, null) ?: PatchChoices.DEFAULT_SEPARATE_PACKAGE,
            keepPatchedApks = saved.getBoolean(PatchChoiceKeys.KEEP_PATCHED_APKS, false),
        )
    }

    private fun currentKeySha(): String? = PatchJob.existingKeySha(workspace)

    private fun appVersion(): String = runCatching {
        @Suppress("DEPRECATION")
        packageManager.getPackageInfo(packageName, 0).versionName
    }.getOrNull().orEmpty()

    private fun confirm(title: String, message: String, onCancel: (() -> Unit)? = null, onOk: () -> Unit) {
        AlertDialog.Builder(this).setTitle(title).setMessage(message)
            .setPositiveButton("Continue") { _, _ -> onOk() }
            .setNegativeButton(android.R.string.cancel) { _, _ -> onCancel?.invoke() }
            .setOnCancelListener { onCancel?.invoke() }
            .show()
    }

    private fun toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    companion object {
        private const val TAG = "FushichoManager"
        private const val REQUEST_PICK = 1
        private const val REQUEST_LOG = 2
        private const val REQUEST_NOTIFICATIONS = 3
        private const val KEY_AWAITING_PERMISSION = "awaitingInstallPermission"
        private const val KEY_ASKED_NOTIFICATIONS = "askedNotifications"
        private const val KEY_PLAY_PROTECT_DISMISSED = "playProtectNoteDismissed"
        private const val NOTE_COLOR = 0xFF9E9E9E.toInt()
        private val EXECUTOR = Executors.newSingleThreadExecutor()
        private val STATUS_EXECUTOR = Executors.newSingleThreadExecutor()
        private const val TOS_NOTE = "\n\nClient mods break Discord's Terms of Service; accounts can be banned."
    }
}

