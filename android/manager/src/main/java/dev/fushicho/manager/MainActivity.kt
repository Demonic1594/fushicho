// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.Manifest
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.content.res.ColorStateList
import android.content.res.Configuration
import android.graphics.Typeface
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.text.InputFilter
import android.text.SpannableStringBuilder
import android.text.Spanned
import android.text.style.ForegroundColorSpan
import android.text.style.StyleSpan
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.Menu
import android.view.MenuItem
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import dev.fushicho.manager.core.BackgroundRules
import dev.fushicho.manager.core.BaseTheme
import dev.fushicho.manager.core.DiscordState
import dev.fushicho.manager.core.Fushicho
import dev.fushicho.manager.core.HomeCards
import dev.fushicho.manager.core.InstallPlans
import dev.fushicho.manager.core.InstallStatus
import dev.fushicho.manager.core.InstallerChoice
import dev.fushicho.manager.core.ManagerKeys
import dev.fushicho.manager.core.PatchChoiceKeys
import dev.fushicho.manager.core.PatchChoices
import dev.fushicho.manager.core.PermissionChecklist
import dev.fushicho.manager.core.PermissionFacts
import dev.fushicho.manager.core.ResumeInstall
import dev.fushicho.manager.core.RunOutcome
import dev.fushicho.manager.core.RunPlans
import dev.fushicho.manager.core.RunSteps
import dev.fushicho.manager.core.StepGroup
import dev.fushicho.manager.core.StepId
import dev.fushicho.manager.core.StepState
import dev.fushicho.manager.core.Themes
import dev.fushicho.manager.ui.ScreenActivity
import java.util.concurrent.Executors

/**
 * Home screen: a card for each installed Discord (official channels and the separate app) with
 * its state and actions, and the steps and progress of a run. Settings, permissions, plugins and
 * help are screens of their own. Plain framework views, no AndroidX.
 *
 * Flow: patch options -> patch (background) -> uninstall the differently-signed Discord if needed
 * (system dialog, or `pm` with the root installer) -> install the patched APKs in one session
 * (system dialog, or `pm` with root) -> done.
 */
class MainActivity : ScreenActivity() {

    private val main = Handler(Looper.getMainLooper())
    private lateinit var bannerBox: LinearLayout
    private lateinit var pendingBox: LinearLayout
    private lateinit var cardsBox: LinearLayout
    private lateinit var loaderText: TextView
    private lateinit var filesButton: Button
    private lateinit var runCard: LinearLayout
    private lateinit var statusText: TextView
    private lateinit var progressBar: ProgressBar
    private lateinit var stepsText: TextView
    private lateinit var logText: TextView
    private lateinit var logToggle: Button
    private val workspace by lazy { Workspace(this) }
    private val prefs by lazy { getSharedPreferences(PatchChoiceKeys.PREFS, MODE_PRIVATE) }
    private val stateListener: () -> Unit = { main.post(::renderProgress) }

    /** A saved patch choice, read the way [options] expects it (see [PatchChoiceKeys]). */
    /** Runs once the notification permission question is answered (see [withNotificationPermission]). */
    private var afterNotificationQuestion: (() -> Unit)? = null

    /** The full log is shown under the steps only when asked for. */
    private var showLog = false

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
        showLog = savedInstanceState?.getBoolean(KEY_SHOW_LOG) ?: false
        buildUi()
        State.addListener(stateListener)
        val handled = handleIntent(intent)
        if (!handled && savedInstanceState == null &&
            PermissionChecklist.showAtStart(settings.getBoolean(ManagerKeys.CHECKLIST_SEEN, false))) {
            startActivity(Intent(this, PermissionsActivity::class.java).putExtra(PermissionsActivity.EXTRA_FIRST_START, true))
        }
    }

    override fun onDestroy() {
        State.removeListener(stateListener)
        main.removeCallbacks(ticker)
        super.onDestroy()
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

    /** Never while patching or installing: a recreated screen would lose the run's callbacks. */
    override fun canRecreate(): Boolean = !State.busy && !awaitingInstallPermission

    /** configChanges includes uiMode (see the manifest): follow the system's dark theme by hand. */
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        val followsSystem = Themes.base(themeChoice(), Build.VERSION.SDK_INT) == BaseTheme.DAY_NIGHT
        if (followsSystem && systemNight(newConfig) != palette.dark && canRecreate()) recreate()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(KEY_AWAITING_PERMISSION, awaitingInstallPermission)
        outState.putBoolean(KEY_SHOW_LOG, showLog)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    override fun onCreateOptionsMenu(menu: Menu): Boolean {
        menu.add(0, MENU_PLUGINS, 0, "Plugins").setShowAsAction(MenuItem.SHOW_AS_ACTION_IF_ROOM)
        menu.add(0, MENU_SETTINGS, 1, "Settings").setShowAsAction(MenuItem.SHOW_AS_ACTION_IF_ROOM)
        menu.add(0, MENU_HELP, 2, "Help").setShowAsAction(MenuItem.SHOW_AS_ACTION_NEVER)
        return true
    }

    override fun onOptionsItemSelected(item: MenuItem): Boolean {
        val target = when (item.itemId) {
            MENU_PLUGINS -> PluginsActivity::class.java
            MENU_SETTINGS -> SettingsActivity::class.java
            MENU_HELP -> HelpActivity::class.java
            else -> return super.onOptionsItemSelected(item)
        }
        startActivity(Intent(this, target))
        return true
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
                    "or patch again (for example with other patch options)?")
                .setPositiveButton("Install it") { _, _ -> continueInstall() }
                .setNeutralButton("Patch again") { _, _ -> showPatchOptions(null, ::confirmPatchFromInstalled) }
                .setNegativeButton(android.R.string.cancel, null)
                .show()
            return
        }
        showPatchOptions(null, ::confirmPatchFromInstalled)
    }

    private fun confirmPatchFromInstalled() {
        val found = DiscordInfo.find(packageManager, workspace.scratch)
        val state = InstallPlans.state(found?.summary, currentKeySha())
        val beside = prefs.getBoolean(PatchChoiceKeys.BESIDE_OFFICIAL, false)
        val message = when {
            state == DiscordState.NOT_INSTALLED ->
                return toast("Install Discord from the Play Store first, or use \"Use APK files\".")
            beside ->
                "The manager makes a patched copy of the Discord installed on this phone and installs it as a " +
                    "separate app (${prefs.getString(PatchChoiceKeys.SEPARATE_PACKAGE, PatchChoices.DEFAULT_SEPARATE_PACKAGE)}). " +
                    "The official Discord stays as it is.\n\nExperimental: push notifications and Google sign-in " +
                    "may not work in the separate app."
            state == DiscordState.FUSHICHO_OURS ->
                "Discord will be re-patched with the loader in this manager and updated in place. Your login and data stay."
            state == DiscordState.OFFICIAL ->
                "The manager makes a patched copy of the Discord installed on this phone.\n\n" +
                    "Android can only replace an app with one signed by the same key, so the official Discord " +
                    "has to be uninstalled before the patched one is installed. You will be logged out and " +
                    "Discord's local data (cache, drafts, settings on this phone) is deleted. Turn off Play Store " +
                    "auto-update for Discord afterwards."
            else ->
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

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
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
        if (!BackgroundRules.shouldAskForNotifications(Build.VERSION.SDK_INT, granted, prefs.getBoolean(ManagerKeys.ASKED_NOTIFICATIONS, false))) {
            action()
            return
        }
        prefs.edit().putBoolean(ManagerKeys.ASKED_NOTIFICATIONS, true)
            .putInt(ManagerKeys.NOTIFICATION_ASKS, prefs.getInt(ManagerKeys.NOTIFICATION_ASKS, 0) + 1).apply()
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

    /** The installer to use now: root only when chosen in Settings and `su` is still there. */
    private fun installer(): InstallerChoice =
        InstallerChoice.effective(InstallerChoice.fromKey(settings.getString(ManagerKeys.INSTALLER, null)), RootInstall.available())

    /** Uninstalls first if needed, then installs the pending patched APKs. */
    private fun continueInstall() {
        if (State.busy) return
        val pending = Pending.load(this) ?: return toast("Nothing to install. Patch first.")
        if (installer() == InstallerChoice.ROOT) {
            // `pm` through su needs neither "install unknown apps" nor a confirmation dialog.
            withNotificationPermission { startInstall(pending) }
            return
        }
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
        val root = installer() == InstallerChoice.ROOT
        if (plan.needsUninstall) {
            confirm("Uninstall ${pending.packageName}", "The installed Discord is signed with a different key and must " +
                "be uninstalled first. This deletes its data on this phone and logs you out. Continue?",
                onCancel = {
                    steps.fail(StepId.UNINSTALL_OLD, "You chose not to uninstall it")
                    steps.skip(StepId.INSTALL, "The old Discord is still installed")
                    saveInstallLog(RunOutcome.PATCHED)
                    State.changed()
                }) {
                State.log("Uninstalling ${pending.packageName}" + if (root) " with root" else "")
                steps.start(StepId.UNINSTALL_OLD, if (root) "Uninstalling with root" else "Waiting for you to confirm")
                saveInstallLog(RunOutcome.RUNNING)
                State.changed()
                startTicker()
                if (root) {
                    EXECUTOR.execute {
                        val error = runCatching { RootInstall.uninstall(pending.packageName) }.exceptionOrNull()
                        main.post {
                            val status = if (error == null) InstallStatus.SUCCESS else InstallStatus.FAILURE
                            onPackageResult(uninstall = true, thenInstall = true, status = status, message = error?.message)
                        }
                    }
                    return@confirm
                }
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
        val root = installer() == InstallerChoice.ROOT
        State.begin()
        steps.start(StepId.INSTALL, "Writing ${pending.outputs.size} APK file(s) to " + if (root) "pm (root)" else "Android's installer")
        State.progress("Installing ${pending.outputs.size} APK file(s)", -1)
        WorkService.start(this)
        startTicker()
        val app = applicationContext
        if (root) {
            EXECUTOR.execute {
                RunRecorder.saveInstall(app, RunOutcome.RUNNING)
                val error = runCatching { RootInstall.install(pending.outputs, State::log) }.exceptionOrNull()
                if (error != null) Log.e(TAG, "Root install failed", error)
                main.post {
                    val status = if (error == null) InstallStatus.SUCCESS else InstallStatus.FAILURE
                    onPackageResult(uninstall = false, thenInstall = false, status = status, message = error?.message)
                }
            }
            return
        }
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
        if (!BackgroundRules.shouldShowPlayProtectNote(prefs.getBoolean(ManagerKeys.PLAY_PROTECT_DISMISSED, false), playProtectShown)) {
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
                prefs.edit().putBoolean(ManagerKeys.PLAY_PROTECT_DISMISSED, true).apply()
                next()
            }
            .setNegativeButton(android.R.string.cancel, null)
            .show()
    }

    /** True if [intent] was a notification tap or an install/uninstall result (handled or refused). */
    private fun handleIntent(intent: Intent?): Boolean {
        val action = intent?.action ?: return false
        if (action == Notifications.ACTION_INSTALL_PENDING || action == Notifications.ACTION_OPEN) {
            setIntent(Intent(this, MainActivity::class.java))
            // Only this app's PendingIntents reach the non-exported alias.
            if (intent.component?.className != Notifications.OPEN_ALIAS) return true
            if (action == Notifications.ACTION_INSTALL_PENDING && !State.busy) main.post { continueInstall() }
            return true
        }
        return handleResult(intent)
    }

    private fun handleResult(intent: Intent?): Boolean {
        val action = intent?.action ?: return false
        if (action != PackageOps.ACTION_INSTALL_RESULT && action != PackageOps.ACTION_UNINSTALL_RESULT) return false
        setIntent(Intent(this, MainActivity::class.java)) // don't handle again after rotation/recreation
        // This activity is exported: anything can send it these actions. Only results of our own
        // requests (non-exported alias + nonce) are acted on; see PackageOps and ResultGuard.
        if (!PackageOps.isOurResult(this, intent)) {
            Log.w(TAG, "Ignored an install/uninstall result this manager didn't request")
            return true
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
            return true
        }
        val uninstall = action == PackageOps.ACTION_UNINSTALL_RESULT
        val thenInstall = intent.getBooleanExtra(PackageOps.EXTRA_THEN_INSTALL, false)
        onPackageResult(uninstall, thenInstall, status, message)
        return true
    }

    /**
     * The end of an install or uninstall: a verified result from Android's installer, or the root
     * installer's outcome. [status] is one of [InstallStatus].
     */
    private fun onPackageResult(uninstall: Boolean, thenInstall: Boolean, status: Int, message: String?) {
        State.log("${if (uninstall) "Uninstall" else "Install"} result: $status ${message.orEmpty()}")
        if (uninstall && !thenInstall) {
            // The separate "Uninstall" button: not part of a run.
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
                    "tap \"Install\" under \"Patched Discord is ready\" when you want to continue.")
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

    private fun uninstallApp(pkg: String, title: String) {
        if (State.busy) return
        confirm("Uninstall $title", "Uninstall $pkg? Its data on this phone is deleted. " +
            "Afterwards you can install the official app from the Play Store.") {
            runCatching { PackageOps.uninstall(this, pkg, thenInstall = false) }
                .onFailure { toast("Couldn't start uninstall: ${it.message}") }
        }
    }

    private fun openApp(pkg: String) {
        val launch = packageManager.getLaunchIntentForPackage(pkg) ?: return toast("Can't open $pkg")
        try {
            startActivity(launch)
        } catch (e: ActivityNotFoundException) {
            toast("Can't open $pkg")
        }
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

    // ---------------------------------------------------------------- patch options

    /**
     * The patch options, shown before every run (see [PatchChoices]). They are saved when the user
     * continues, then [next] starts the run. [beside] non-null presets the "install beside the
     * official Discord" switch (the separate app's card).
     */
    private fun showPatchOptions(beside: Boolean?, next: () -> Unit) {
        if (State.busy) return
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(20), dp(8), dp(20), dp(8))
        }
        body(column, "App name on the home screen (empty: Discord's own name)", secondary = true)
        val appName = textField("Discord", prefs.getString(PatchChoiceKeys.APP_NAME, null)).apply {
            filters = arrayOf(InputFilter.LengthFilter(PatchChoices.MAX_APP_NAME))
        }
        column.addView(appName)

        val packageBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val besideOn = beside ?: prefs.getBoolean(PatchChoiceKeys.BESIDE_OFFICIAL, false)
        val besideSwitch = switchRow(column, "Install beside the official Discord (experimental)",
            "A separate app with its own package name; the official Discord stays installed.", besideOn) { _, on ->
            packageBox.visibility = if (on) View.VISIBLE else View.GONE
        }
        body(packageBox, "Package name of the separate app", secondary = true)
        val packageField = textField(PatchChoices.DEFAULT_SEPARATE_PACKAGE,
            prefs.getString(PatchChoiceKeys.SEPARATE_PACKAGE, PatchChoices.DEFAULT_SEPARATE_PACKAGE))
        packageBox.addView(packageField)
        body(packageBox, "Push notifications and Google sign-in may not work in the separate app: they are tied to " +
            "Discord's own package name. It has its own login, plugins and settings.", size = 13f)
            .setTextColor(palette.warning)
        packageBox.visibility = if (besideOn) View.VISIBLE else View.GONE
        column.addView(packageBox)

        val sig = switchRow(column, "Signature spoofing (recommended)",
            "Discord sees its original signature, which keeps sign-in and Google services working.",
            prefs.getBoolean(PatchChoiceKeys.SIG_BYPASS, true)) { _, _ -> }
        val files = switchRow(column, "Show Discord's files in the Files app",
            "Lets the Plugins screen add plugins without root.", prefs.getBoolean(PatchChoiceKeys.FILES_ACCESS, false)) { box, on ->
            if (on) filesAccessWarning(box)
        }
        val keep = switchRow(column, "Keep patched APKs",
            "Keeps the patched APK files after installing, to export them from Settings.",
            prefs.getBoolean(PatchChoiceKeys.KEEP_PATCHED_APKS, false)) { _, _ -> }

        val dialog = AlertDialog.Builder(this).setTitle("Patch options")
            .setView(ScrollView(this).apply { addView(column) })
            .setPositiveButton("Continue", null)
            .setNegativeButton(android.R.string.cancel, null)
            .create()
        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val besideNow = besideSwitch.isChecked
                val pkg = packageField.text.toString().trim()
                val problem = PatchChoices.packageProblem(pkg)
                if (besideNow && problem != null) {
                    packageField.error = problem
                    packageField.requestFocus()
                    return@setOnClickListener
                }
                val name = PatchChoices.cleanAppName(appName.text.toString())
                val edit = prefs.edit()
                if (name == null) edit.remove(PatchChoiceKeys.APP_NAME) else edit.putString(PatchChoiceKeys.APP_NAME, name)
                if (problem == null) edit.putString(PatchChoiceKeys.SEPARATE_PACKAGE, pkg)
                edit.putBoolean(PatchChoiceKeys.BESIDE_OFFICIAL, besideNow)
                    .putBoolean(PatchChoiceKeys.SIG_BYPASS, sig.isChecked)
                    .putBoolean(PatchChoiceKeys.FILES_ACCESS, files.isChecked)
                    .putBoolean(PatchChoiceKeys.KEEP_PATCHED_APKS, keep.isChecked)
                    .apply()
                dialog.dismiss()
                next()
            }
        }
        dialog.show()
    }

    private fun filesAccessWarning(box: Switch) {
        AlertDialog.Builder(this).setTitle("Files access")
            .setMessage("The patched Discord will show its private folder (including your login data) in the " +
                "system Files app. The folder becomes readable AND writable by anyone who can unlock this phone " +
                "and by any app you grant it to. Anything written to files/fushicho/plugins runs inside Discord " +
                "with full access to your account. Only turn this on if you need to add plugins or edit config.json.")
            .setPositiveButton("Turn on", null)
            .setNegativeButton(android.R.string.cancel) { _, _ -> box.isChecked = false }
            .setOnCancelListener { box.isChecked = false }
            .show()
    }

    // ---------------------------------------------------------------- rendering

    /** The phone's state, read off the main thread (it opens APK files and the keystore). */
    private class Snapshot(
        val apps: List<InstalledApp>,
        /** The Discord that "Install Fushicho" patches (the first of com.discord, .beta, .alpha). */
        val source: String?,
        val bundledLoader: String?,
        val pending: Pending?,
    )

    private var snapshot: Snapshot? = null

    /** Set while the user is on Android's "install unknown apps" screen for this manager. */
    private var awaitingInstallPermission = false

    /** The Play Protect note was shown in this process (it is shown again later until dismissed for good). */
    private var playProtectShown = false

    private fun refreshStatus() {
        val app = applicationContext
        STATUS_EXECUTOR.execute {
            val keySha = currentKeySha()
            val found = DiscordInfo.find(app.packageManager, workspace.scratch)
            // An official Discord on the phone teaches the manager Discord's signer (for "Use APK files").
            if (found != null) runCatching { SignerStore.learnFromInstalled(app, found, InstallPlans.state(found.summary, keySha)) }
            val snap = Snapshot(
                runCatching { InstalledApps.read(app, keySha) }.getOrDefault(emptyList()),
                found?.summary?.packageName,
                runCatching { LoaderInfo.bundledVersion(app) }.getOrNull(),
                Pending.load(app),
            )
            main.post {
                if (isFinishing || isDestroyed) return@post
                snapshot = snap
                renderStatus()
            }
        }
    }

    private fun buildUi() {
        val column = setScreen("Fushicho Manager", up = false)
        body(column, "Installs Fushicho into Discord on phones without root. Rooted phones can use the loader module " +
            "in LSPosed/Vector instead.", secondary = true)
        loaderText = body(column, "", secondary = true, size = 13f).apply { setPadding(0, dp(2), 0, dp(12)) }
        bannerBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        pendingBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        cardsBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        column.addView(bannerBox)
        column.addView(pendingBox)
        column.addView(cardsBox)

        filesButton = button("Use APK files…", ButtonStyle.TONAL) { if (!State.busy) showPatchOptions(null, ::pickFiles) }
        buttonRow(column, filesButton)

        runCard = card(column)
        title(runCard, "Progress", 16f)
        statusText = body(runCard, "")
        progressBar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
            max = 100
            progressTintList = ColorStateList.valueOf(palette.accent)
            indeterminateTintList = ColorStateList.valueOf(palette.accent)
        }
        runCard.addView(progressBar)
        stepsText = TextView(this).apply {
            setTextColor(palette.text)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
            setTextIsSelectable(true)
            setPadding(0, dp(8), 0, 0)
        }
        runCard.addView(stepsText)
        logToggle = button("Show log", ButtonStyle.TEXT) {
            showLog = !showLog
            renderProgress()
        }
        buttonRow(runCard, logToggle, button("Copy log", ButtonStyle.TEXT, ::copyLog),
            button("Install logs", ButtonStyle.TEXT) { ManagerDialogs.installLogs(this) })
        logText = TextView(this).apply {
            typeface = Typeface.MONOSPACE
            setTextColor(palette.textSecondary)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
            setTextIsSelectable(true)
            setPadding(0, dp(8), 0, 0)
        }
        runCard.addView(logText)
        runCard.visibility = View.GONE
    }

    private fun renderStatus() {
        if (!::cardsBox.isInitialized) return
        val snap = snapshot ?: return
        loaderText.text = HomeCards.loaderLine(snap.bundledLoader, null)
        renderBanner()

        pendingBox.removeAllViews()
        snap.pending?.let { pending ->
            val c = card(pendingBox, palette.tonal)
            title(c, "Patched Discord is ready", 16f).setTextColor(palette.onTonal)
            body(c, "${pending.outputs.size} APK file(s) for ${pending.packageName}, not installed yet.").setTextColor(palette.onTonal)
            buttonRow(c, busySensitive(button("Install", ButtonStyle.FILLED, ::continueInstall)))
        }

        cardsBox.removeAllViews()
        if (snap.apps.isEmpty()) {
            val c = card(cardsBox)
            title(c, "Discord isn't installed")
            body(c, "Install Discord from the Play Store, then come back. Or patch Discord's APK files with \"Use APK files…\".",
                secondary = true)
            buttonRow(c, button("Get Discord", ButtonStyle.FILLED, ::openPlayStore))
        }
        for (app in snap.apps) {
            val model = HomeCards.card(app.info, app.state, snap.bundledLoader, app.info.packageName == snap.source, app.separate, app.label)
            val c = card(cardsBox)
            val head = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            title(head, model.title).layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            model.badge?.let { head.addView(badge(it, warn = it == "Update available")) }
            c.addView(head)
            body(c, model.versionLine, secondary = true, size = 13f)
            body(c, model.stateLine)
            if (app.info.embeddedLoaderVersion != null) {
                body(c, HomeCards.loaderLine(snap.bundledLoader, app.info.embeddedLoaderVersion), secondary = true, size = 13f)
            }
            val primary = model.primary?.let { label ->
                busySensitive(button(label, ButtonStyle.FILLED) {
                    if (model.separate) showPatchOptions(true, ::confirmPatchFromInstalled) else startFromInstalled()
                })
            }
            val open = if (model.canOpen) button("Open", ButtonStyle.TONAL) { openApp(model.packageName) } else null
            val remove = if (model.canUninstall) {
                busySensitive(button("Uninstall", ButtonStyle.TEXT) { uninstallApp(model.packageName, model.title) })
            } else null
            buttonRow(c, primary, open, remove)
        }
        renderProgress()
    }

    /** A card at the top while something the manager can't install without is missing. */
    private fun renderBanner() {
        bannerBox.removeAllViews()
        val facts = PermissionFacts(
            sdk = Build.VERSION.SDK_INT,
            canInstallApps = packageManager.canRequestPackageInstalls(),
            notificationsGranted = Build.VERSION.SDK_INT < 33 ||
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED,
            notificationAsks = settings.getInt(ManagerKeys.NOTIFICATION_ASKS, 0),
            notificationRationale = false,
            ignoringBatteryOptimizations = getSystemService(PowerManager::class.java)?.isIgnoringBatteryOptimizations(packageName) == true,
            installer = installer(),
        )
        if (!PermissionChecklist.requiredMissing(PermissionChecklist.rows(facts))) return
        val c = card(bannerBox, palette.tonal)
        title(c, "Finish setting up", 16f).setTextColor(palette.onTonal)
        body(c, "Android needs your permission for the manager to install apps.").setTextColor(palette.onTonal)
        buttonRow(c, button("Open checklist", ButtonStyle.FILLED) {
            startActivity(Intent(this, PermissionsActivity::class.java))
        })
    }

    /** Marks a button that starts work: it is disabled while a run is going. */
    private fun busySensitive(b: Button): Button = b.apply {
        tag = TAG_BUSY_SENSITIVE
        isEnabled = !State.busy
    }

    /** Cheap: called for every log line. */
    private fun renderProgress() {
        if (!::runCard.isInitialized) return
        val busy = State.busy
        filesButton.isEnabled = !busy
        setBusyEnabled(cardsBox, !busy)
        setBusyEnabled(pendingBox, !busy)
        val hasRun = busy || State.steps != null || State.status.isNotEmpty()
        runCard.visibility = if (hasRun) View.VISIBLE else View.GONE
        statusText.text = State.status
        progressBar.visibility = if (busy) View.VISIBLE else View.GONE
        progressBar.isIndeterminate = State.percent < 0
        if (State.percent >= 0) progressBar.progress = State.percent
        renderSteps()
        logToggle.text = if (showLog) "Hide log" else "Show log"
        logText.visibility = if (showLog) View.VISIBLE else View.GONE
        if (showLog) logText.text = State.logText()
    }

    private fun setBusyEnabled(group: ViewGroup, enabled: Boolean) {
        for (i in 0 until group.childCount) {
            val v = group.getChildAt(i)
            if (v.tag == TAG_BUSY_SENSITIVE) v.isEnabled = enabled
            if (v is ViewGroup) setBusyEnabled(v, enabled)
        }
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
                val color = if (row.state == StepState.ERROR) colorFor(StepState.ERROR) else palette.textSecondary
                out.setSpan(ForegroundColorSpan(color), noteStart, out.length, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE)
            }
        }
        stepsText.text = out
    }

    private fun colorFor(state: StepState): Int = when (state) {
        StepState.SUCCESS -> palette.success
        StepState.ERROR -> palette.error
        StepState.RUNNING -> palette.accent
        StepState.PENDING, StepState.SKIPPED -> palette.textSecondary
    }

    // ---------------------------------------------------------------- helpers

    private fun options() = PatchOptions.from(patchChoices())

    /** What the user chose, from the saved choices ([PatchChoiceKeys]). */
    private fun patchChoices(): PatchChoices = PatchChoices(
        sigBypass = prefs.getBoolean(PatchChoiceKeys.SIG_BYPASS, true),
        filesAccess = prefs.getBoolean(PatchChoiceKeys.FILES_ACCESS, false),
        appName = prefs.getString(PatchChoiceKeys.APP_NAME, null),
        besideOfficial = prefs.getBoolean(PatchChoiceKeys.BESIDE_OFFICIAL, false),
        separatePackage = prefs.getString(PatchChoiceKeys.SEPARATE_PACKAGE, null) ?: PatchChoices.DEFAULT_SEPARATE_PACKAGE,
        keepPatchedApks = prefs.getBoolean(PatchChoiceKeys.KEEP_PATCHED_APKS, false),
    )

    private fun currentKeySha(): String? = PatchJob.existingKeySha(workspace)

    companion object {
        private const val TAG = "FushichoManager"
        private const val REQUEST_PICK = 1
        private const val REQUEST_NOTIFICATIONS = 3
        private const val KEY_AWAITING_PERMISSION = "awaitingInstallPermission"
        private const val KEY_SHOW_LOG = "showLog"
        private const val MENU_PLUGINS = 1
        private const val MENU_SETTINGS = 2
        private const val MENU_HELP = 3
        private const val TAG_BUSY_SENSITIVE = "busySensitive"
        private val EXECUTOR = Executors.newSingleThreadExecutor()
        private val STATUS_EXECUTOR = Executors.newSingleThreadExecutor()
        private const val TOS_NOTE = "\n\nClient mods break Discord's Terms of Service; accounts can be banned."
    }
}
