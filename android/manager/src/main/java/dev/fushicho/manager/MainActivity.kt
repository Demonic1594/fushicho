// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.Manifest
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.drawable.Drawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import dev.fushicho.manager.core.BackgroundRules
import dev.fushicho.manager.core.BaseTheme
import dev.fushicho.manager.core.DiscordState
import dev.fushicho.manager.core.Fushicho
import dev.fushicho.manager.core.Hero
import dev.fushicho.manager.core.HeroKind
import dev.fushicho.manager.core.HomeCards
import dev.fushicho.manager.core.HomeHero
import dev.fushicho.manager.core.InstallPlans
import dev.fushicho.manager.core.InstallStatus
import dev.fushicho.manager.core.InstalledDiscord
import dev.fushicho.manager.core.InstallerChoice
import dev.fushicho.manager.core.LogList
import dev.fushicho.manager.core.ManagerKeys
import dev.fushicho.manager.core.PatchChoiceKeys
import dev.fushicho.manager.core.PatchChoices
import dev.fushicho.manager.core.PermissionChecklist
import dev.fushicho.manager.core.PermissionFacts
import dev.fushicho.manager.core.ResumeInstall
import dev.fushicho.manager.core.RunFailure
import dev.fushicho.manager.core.RunOutcome
import dev.fushicho.manager.core.RunPlans
import dev.fushicho.manager.core.RunSteps
import dev.fushicho.manager.core.StepId
import dev.fushicho.manager.core.StepState
import dev.fushicho.manager.core.Themes
import dev.fushicho.manager.core.Tone
import dev.fushicho.manager.core.Versions
import dev.fushicho.manager.core.LoaderBuild
import dev.fushicho.manager.ui.ButtonStyle
import dev.fushicho.manager.ui.CardTone
import dev.fushicho.manager.ui.Icon
import dev.fushicho.manager.ui.Motion
import dev.fushicho.manager.ui.PhoenixDrawable
import dev.fushicho.manager.ui.Radius
import dev.fushicho.manager.ui.ScreenActivity
import dev.fushicho.manager.ui.Space
import dev.fushicho.manager.ui.Tab
import dev.fushicho.manager.ui.TimelineView
import dev.fushicho.manager.ui.Type
import java.util.concurrent.Executors

/**
 * Home: the main action (install, update, install the ready patched Discord), a card for each
 * installed Discord (official channels and the separate app) with its state and actions, and,
 * during and after a run, its steps as a timeline with the live log and the result. Plain
 * framework views, no AndroidX.
 *
 * Flow: patch options (their own screen) -> patch (background) -> uninstall the differently-signed
 * Discord if needed (system dialog, or `pm` with the root installer) -> install the patched APKs
 * in one session (system dialog, or `pm` with root) -> done.
 */
class MainActivity : ScreenActivity() {

    override val tab = Tab.HOME

    private val main = Handler(Looper.getMainLooper())
    private lateinit var versionText: TextView
    private lateinit var bannerBox: LinearLayout
    private lateinit var heroBox: LinearLayout
    private lateinit var runBox: LinearLayout
    private lateinit var resultBox: LinearLayout
    private lateinit var cardsBox: LinearLayout
    private lateinit var filesRow: View
    private lateinit var timeline: TimelineView
    private lateinit var logRow: LinearLayout
    private lateinit var logChevron: ImageView
    private lateinit var logBox: LinearLayout
    private lateinit var logText: TextView
    private var heroStatus: TextView? = null
    private var heroBar: ProgressBar? = null
    private var heroKey: Any? = null
    private var resultKey: Any? = null
    private val workspace by lazy { Workspace(this) }
    private val prefs by lazy { getSharedPreferences(PatchChoiceKeys.PREFS, MODE_PRIVATE) }
    private val stateListener: () -> Unit = { main.post(::renderProgress) }

    /** Runs once the notification permission question is answered (see [withNotificationPermission]). */
    private var afterNotificationQuestion: (() -> Unit)? = null

    /** The live log is shown under the steps only when asked for. */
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
        installWhenBack = savedInstanceState?.getBoolean(KEY_INSTALL_WHEN_BACK) ?: false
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
        if (::timeline.isInitialized) timeline.stopPulses()
        super.onDestroy()
    }

    override fun onPause() {
        inFront = false
        super.onPause()
    }

    override fun onResume() {
        super.onResume()
        inFront = true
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
            else if (ResumeInstall.stillRefused(true, packageManager.canRequestPackageInstalls(), Pending.load(this) != null, State.busy)) {
                dialog().icon(Icon.WARNING).title("Installing isn't allowed yet")
                    .message("The switch for this manager is still off, so Android won't let it install the patched Discord. " +
                        "The patched Discord stays ready.\n\nIf the switch can't be turned on, something on the phone blocks it: " +
                        "Android's Advanced Protection, Samsung's Auto Blocker, a work profile, parental controls, or a phone " +
                        "call going on right now.")
                    .button("Not now")
                    .button("Open the setting", ButtonStyle.PRIMARY, action = ::openInstallPermission)
                    .show()
            }
        } else if (installWhenBack) {
            // Patching ended while another manager screen was on top: offer the install now.
            installWhenBack = false
            if (!State.busy && Pending.load(this) != null) continueInstall()
        }
    }

    /**
     * Never while patching or installing: a recreated screen would lose the run's callbacks. Nor
     * when onResume is about to continue an install (its dialogs belong to this instance).
     */
    override fun canRecreate(): Boolean = !State.busy && !awaitingInstallPermission && !installWhenBack

    /** configChanges includes uiMode (see the manifest): follow the system's dark theme by hand. */
    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        val followsSystem = Themes.base(themeChoice(), Build.VERSION.SDK_INT) == BaseTheme.DAY_NIGHT
        if (followsSystem && systemNight(newConfig) != ui.c.dark && canRecreate()) recreate()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean(KEY_AWAITING_PERMISSION, awaitingInstallPermission)
        outState.putBoolean(KEY_SHOW_LOG, showLog)
        outState.putBoolean(KEY_INSTALL_WHEN_BACK, installWhenBack)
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
            dialog().icon(Icon.DOWNLOAD).title("Patched Discord is ready")
                .message("The last run already made a patched Discord that isn't installed yet. Install that one, " +
                    "or patch again (for example with other patch options)?")
                .button("Cancel")
                .button("Patch again", ButtonStyle.TEXT) { showPatchOptions(null, REQUEST_OPTIONS_INSTALLED) }
                .button("Install it", ButtonStyle.PRIMARY) { continueInstall() }
                .show()
            return
        }
        showPatchOptions(null, REQUEST_OPTIONS_INSTALLED)
    }

    private fun confirmPatchFromInstalled() {
        if (State.busy) return
        val choices = patchChoices()
        val beside = choices.besideOfficial
        // The source is the official Discord (or, beside it, the newer of it and the separate copy);
        // the target is what gets installed over: the official app, or the separate copy.
        val official = DiscordInfo.find(packageManager, workspace.scratch)
        val target = if (beside) DiscordInfo.findTarget(packageManager, choices, workspace.scratch) else official
        val state = InstallPlans.state(target?.summary, currentKeySha())
        val message = when {
            official == null && target == null ->
                return toast("Install Discord from the Play Store first, or use \"Use APK files\".")
            beside -> {
                val pkg = choices.separatePackage.trim()
                "The manager makes a patched copy of the Discord installed on this phone and installs it as a " +
                    "separate app ($pkg). The official Discord stays as it is." + when (state) {
                        DiscordState.NOT_INSTALLED -> ""
                        DiscordState.FUSHICHO_OURS -> " The separate copy is updated in place and keeps its login."
                        else -> " The separate copy on this phone is signed with a different key, so it is uninstalled " +
                            "first (its login and data on this phone are deleted)."
                    } + "\n\nExperimental: push notifications and Google sign-in may not work in the separate app."
            }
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
                    "deletes its local data." + if (state == DiscordState.FUSHICHO_OTHER_KEY) {
                        "\n\nIf you have a backup of the key it was signed with, cancel and use Settings › Restore " +
                            "signing key first: Discord is then updated in place instead."
                    } else ""
        }
        confirm(if (beside) "Install beside Discord" else "Install Fushicho", message + TOS_NOTE, icon = Icon.DOWNLOAD) {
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
        if (requestCode == REQUEST_OPTIONS_INSTALLED || requestCode == REQUEST_OPTIONS_FILES) {
            // The patch options were saved by their screen; continue where the user started.
            if (resultCode != RESULT_OK || State.busy) return
            if (requestCode == REQUEST_OPTIONS_INSTALLED) confirmPatchFromInstalled() else pickFiles()
            return
        }
        if (requestCode != REQUEST_PICK || resultCode != RESULT_OK || data == null) return
        val uris = buildList {
            data.clipData?.let { clip -> for (i in 0 until clip.itemCount) add(clip.getItemAt(i).uri) }
            if (isEmpty()) data.data?.let(::add)
        }
        confirm("Patch selected files", icon = Icon.FILE, message = "Patch ${uris.size} selected file(s) and install them as Discord?\n\n" +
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
                    // With another manager screen (a tab, Help) on top, Home's dialogs wouldn't be
                    // seen: the install is offered when Home is back in front (onResume).
                    main.post {
                        if (isFinishing || isDestroyed) return@post
                        when (BackgroundRules.afterPatch(inFront, State.appVisible)) {
                            BackgroundRules.AfterPatch.INSTALL_NOW -> continueInstall()
                            BackgroundRules.AfterPatch.INSTALL_ON_RETURN -> installWhenBack = true
                            BackgroundRules.AfterPatch.NOTIFY -> Unit
                        }
                    }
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
                    State.end(RunFailure.message(e) ?: "Patching failed: ${e.message ?: e.javaClass.simpleName}. Open \"Install logs\" and share the " +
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
                openInstallPermission()
            }
            return
        }
        withPlayProtectNote {
            withNotificationPermission { startInstall(pending) }
        }
    }

    /** Android's "install unknown apps" switch for the manager; the install goes on when the user comes back ([onResume]). */
    private fun openInstallPermission() {
        awaitingInstallPermission = true
        try {
            startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
        } catch (e: ActivityNotFoundException) {
            awaitingInstallPermission = false
            toast("This phone has no settings screen for that.")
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
        val problem = InstallPlans.systemAppProblem(found?.summary, plan)
        if (problem != null) {
            steps.fail(StepId.UNINSTALL_OLD, problem)
            steps.skip(StepId.INSTALL, "The old Discord is still installed")
            saveInstallLog(RunOutcome.FAILED)
            State.end(problem, RunOutcome.FAILED)
        } else if (plan.needsUninstall) {
            val (title, message) = uninstallFirstText(pending.packageName)
            confirm(title, message, ok = "Uninstall", danger = true, icon = Icon.UNINSTALL,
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
                val full = RunFailure.outOfSpace(e)
                val reason = if (full) InstallStatus.describe(InstallStatus.FAILURE_STORAGE, null) else e.message ?: e.javaClass.simpleName
                steps.fail(StepId.INSTALL, reason)
                RunRecorder.saveInstall(app, RunOutcome.FAILED)
                State.end(if (full) reason else "Install failed: $reason", RunOutcome.FAILED)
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
        dialog().icon(Icon.SHIELD).title("If Play Protect warns")
            .message("Google Play Protect may say the patched Discord is unsafe or block it, because it was signed on " +
                "this phone and Play Protect hasn't seen it before.\n\nIf that happens, tap \"More details\" and then " +
                "\"Install anyway\". The manager doesn't turn Play Protect off.\n\nIn some countries Android also blocks apps " +
                "whose maker Google hasn't verified. Allowing them takes a day, so do that before Discord is uninstalled: see Help.")
            .button("Cancel")
            .button("Don't show again") {
                prefs.edit().putBoolean(ManagerKeys.PLAY_PROTECT_DISMISSED, true).apply()
                next()
            }
            .button("Continue", ButtonStyle.PRIMARY) { next() }
            .show()
    }

    /** True if [intent] was a notification tap or an install/uninstall result (handled or refused). */
    private fun handleIntent(intent: Intent?): Boolean {
        val action = intent?.action ?: return false
        if (action == Notifications.ACTION_INSTALL_PENDING || action == Notifications.ACTION_OPEN) {
            setIntent(Intent(this, MainActivity::class.java))
            // Only this app's PendingIntents reach the non-exported alias.
            if (intent.component?.className != Notifications.OPEN_ALIAS) return true
            if (action == Notifications.ACTION_INSTALL_PENDING && !State.busy) {
                installWhenBack = false // this continues it; don't offer it twice from onResume
                main.post { continueInstall() }
            }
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
                    State.installDialogOpen = action == PackageOps.ACTION_INSTALL_RESULT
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
        PackageOps.finish(this, intent)
        val uninstall = action == PackageOps.ACTION_UNINSTALL_RESULT
        val thenInstall = intent.getBooleanExtra(PackageOps.EXTRA_THEN_INSTALL, false)
        val developerCheck = if (intent.hasExtra(InstallStatus.EXTRA_DEVELOPER_CHECK)) intent.getIntExtra(InstallStatus.EXTRA_DEVELOPER_CHECK, 0) else null
        onPackageResult(uninstall, thenInstall, status, message, developerCheck)
        return true
    }

    /**
     * The end of an install or uninstall: a verified result from Android's installer, or the root
     * installer's outcome. [status] is one of [InstallStatus].
     */
    private fun onPackageResult(uninstall: Boolean, thenInstall: Boolean, status: Int, message: String?, developerCheck: Int? = null) {
        State.log("${if (uninstall) "Uninstall" else "Install"} result: $status ${message.orEmpty()}" +
            (developerCheck?.let { " (developer check $it)" } ?: ""))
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
                val pending = Pending.load(this)
                if (pending != null) settleInstalled(app, pending)
                Pending.clear(this)
                saveInstallLog(RunOutcome.INSTALLED)
                EXECUTOR.execute { workspace.clear() }
                State.end("Fushicho is installed. Open Discord and log in. Turn off Play Store auto-update for Discord.",
                    RunOutcome.INSTALLED)
            }
            else -> {
                val reason = InstallStatus.describe(status, message, developerCheck)
                steps.fail(StepId.INSTALL, reason)
                val outcome = if (InstallStatus.cancelled(status, message)) RunOutcome.CANCELLED else RunOutcome.FAILED
                saveInstallLog(outcome)
                State.end(reason, outcome)
            }
        }
        refreshStatus()
    }

    /** What follows from [pending] being installed now. Its files may be moved, so clear the record right after. */
    private fun settleInstalled(app: Context, pending: Pending) {
        SignerStore.setLastPatchConfirmed(app, pending.packageName, pending.signerConfirmed)
        State.installedPackage = pending.packageName
        // Keep (move) the installed APKs when the run asked for it, before the work files go.
        runCatching { PatchJob.keepInstalledApks(app, pending) }
            .onSuccess { kept -> if (kept.isNotEmpty()) State.log("Kept ${kept.size} patched APK file(s) to export from Settings") }
            .onFailure { State.log("Couldn't keep the patched APKs: ${it.message ?: it.javaClass.simpleName}") }
    }

    /**
     * The patched Discord still to be installed, or null. One that Android installed without the
     * result reaching the manager (see [ReadyApks.wereInstalled]) is settled instead of offered again.
     */
    private fun pendingToInstall(app: Context): Pending? {
        val pending = Pending.load(app) ?: return null
        if (State.busy || !pending.wereInstalled(app)) return pending
        EXECUTOR.execute {
            // On the patching thread, and only while nothing runs: the files belong to the last run then.
            if (State.busy || Pending.load(app) != pending) return@execute
            RunRecorder.resumeIfNeeded(app)
            State.log("${pending.packageName} was installed while the manager was closed")
            settleInstalled(app, pending)
            RunRecorder.saveInstall(app, RunOutcome.INSTALLED) // before the record goes: refresh() reads them the other way round
            Pending.clear(app)
            workspace.clear()
        }
        return null
    }

    /** The current run's steps, or install-only steps when the result arrived in a restarted process. */
    private fun stepsForResult(): RunSteps {
        State.steps?.takeIf { it.has(StepId.INSTALL) && !it.state(StepId.INSTALL)!!.isFinished }?.let { return it }
        return RunSteps(RunPlans.installOnly).also { State.steps = it }
    }

    private fun uninstallApp(pkg: String, title: String) {
        if (State.busy) return
        confirm("Uninstall $title?", "Uninstall $pkg? Its data on this phone is deleted. " +
            "Afterwards you can install the official app from the Play Store.", ok = "Uninstall", danger = true, icon = Icon.UNINSTALL) {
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
            try {
                startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/apps/details?id=$pkg")))
            } catch (e2: ActivityNotFoundException) {
                toast("This phone has no Play Store and no browser to get Discord with. Use Discord's APK files instead.")
            }
        }
    }

    private fun copyLog() {
        val clipboard = getSystemService(ClipboardManager::class.java) ?: return toast("Clipboard unavailable")
        clipboard.setPrimaryClip(ClipData.newPlainText("Fushicho Manager log", State.logText()))
        toast("Log copied")
    }

    /** Title and text of the "uninstall first" question before installing as [pkg]. */
    private fun uninstallFirstText(pkg: String): Pair<String, String> {
        if (pkg in Fushicho.DISCORD_PACKAGES) {
            return "Uninstall Discord?" to "The installed Discord ($pkg) is signed with a different key, and Android only " +
                "replaces an app with one signed by the same key. It must be uninstalled first: this deletes its data " +
                "on this phone and logs you out."
        }
        // The separate copy: the copy (made with another key) that holds that package name now is
        // what gets removed. Its label is often "Discord", so the title doesn't use it: it must not
        // read as if the official Discord were uninstalled.
        val holder = InstalledApps.label(packageManager, pkg)?.takeIf { it.isNotBlank() } ?: pkg
        return "Uninstall the separate app?" to "The separate copy installs as $pkg. The app installed under that name now " +
            "($holder) is signed with a different key, and Android only replaces an app with one signed by the same " +
            "key, so it must be uninstalled first. This deletes its data on this phone and logs you out of it. " +
            "The official Discord isn't touched."
    }

    // ---------------------------------------------------------------- patch options

    /**
     * Opens the patch options (shown before every run, see [PatchOptionsActivity]); they are saved
     * when the user continues, and [onActivityResult] goes on with [request]. [beside] non-null
     * presets "install beside the official Discord" (the separate app's card).
     */
    private fun showPatchOptions(beside: Boolean?, request: Int) {
        if (State.busy) return
        val intent = Intent(this, PatchOptionsActivity::class.java)
            .putExtra(PatchOptionsActivity.EXTRA_FOR_FILES, request == REQUEST_OPTIONS_FILES)
        if (beside != null) intent.putExtra(PatchOptionsActivity.EXTRA_BESIDE, beside)
        startActivityForResult(intent, request)
    }

    // ---------------------------------------------------------------- reading the phone

    /** The phone's state, read off the main thread (it opens APK files and the keystore). */
    private class Snapshot(
        val apps: List<InstalledApp>,
        /** The first installed of com.discord, .beta, .alpha (the source "Install Fushicho" patches). */
        val official: InstalledDiscord?,
        /** What the next run installs over: the official app, or the separate copy when chosen. */
        val target: InstalledDiscord?,
        val targetState: DiscordState,
        val choices: PatchChoices,
        val bundledLoader: LoaderBuild?,
        val pending: Pending?,
        val icons: Map<String, Drawable>,
        /** The newest run was cut off ([LogList.wasCutOff]). */
        val cutOff: Boolean,
    )

    private var snapshot: Snapshot? = null

    /** Set while the user is on Android's "install unknown apps" screen for this manager. */
    private var awaitingInstallPermission = false

    /** Home is resumed (not covered by another screen of the manager or another app). */
    private var inFront = false

    /** Patching ended while another manager screen covered Home: continue with the install on return. */
    private var installWhenBack = false

    /** The Play Protect note was shown in this process (it is shown again later until dismissed for good). */
    private var playProtectShown = false

    private fun refreshStatus() {
        val app = applicationContext
        val choices = patchChoices()
        STATUS_EXECUTOR.execute {
            val keySha = currentKeySha()
            val pm = app.packageManager
            val found = runCatching { DiscordInfo.find(pm, workspace.scratch) }.getOrNull()
            // An official Discord on the phone teaches the manager Discord's signer (for "Use APK files").
            if (found != null) runCatching { SignerStore.learnFromInstalled(app, found, InstallPlans.state(found.summary, keySha)) }
            val target = if (choices.besideOfficial) {
                runCatching { DiscordInfo.findTarget(pm, choices, workspace.scratch) }.getOrNull()
            } else found
            val apps = runCatching { InstalledApps.read(app, keySha) }.getOrDefault(emptyList())
            val icons = apps.mapNotNull { a ->
                runCatching { a.info.packageName to pm.getApplicationIcon(a.info.packageName) }.getOrNull()
            }.toMap()
            val pending = pendingToInstall(app)
            // Also true for one that is being settled: its log doesn't say "installed" yet.
            val waits = Pending.load(app) != null
            val newestLog = runCatching { RunRecorder.store(app).list().firstOrNull() }.getOrNull()
            val snap = Snapshot(
                apps, found?.summary, target?.summary, InstallPlans.state(target?.summary, keySha), choices,
                runCatching { LoaderInfo.bundled(app) }.getOrNull(), pending, icons,
                LogList.wasCutOff(newestLog, State.busy, waits, System.currentTimeMillis()),
            )
            main.post {
                if (isFinishing || isDestroyed) return@post
                snapshot = snap
                renderStatus()
            }
        }
    }

    // ---------------------------------------------------------------- building the screen

    private fun buildUi() {
        val column = setHeaderlessScreen()
        title = "Fushicho Manager"

        val header = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(Space.XS), dp(Space.L), 0, dp(Space.M))
        }
        header.addView(ImageView(this).apply {
            setImageDrawable(PhoenixDrawable(dp(44)))
            contentDescription = "Fushicho"
        }, LinearLayout.LayoutParams(dp(44), dp(44)))
        val names = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(Space.M), 0, dp(Space.S), 0)
        }
        names.addView(ui.text("Fushicho Manager", Type.HEADLINE, ui.c.onSurface).apply { isAccessibilityHeading = true })
        versionText = ui.text("Manager ${ManagerDialogs.appVersion(this)}", Type.CAPTION, ui.c.onSurfaceVariant)
        names.addView(versionText)
        header.addView(names, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        header.addView(ui.iconButton(Icon.HELP, "Help") { startActivity(Intent(this, HelpActivity::class.java)) })
        column.addView(header)

        bannerBox = box(column)
        heroBox = box(column)
        resultBox = box(column)
        runBox = box(column)
        buildRunCard()
        ui.section(column, "Your Discord apps")
        cardsBox = box(column)
        ui.section(column, "Other ways to install")
        val other = ui.card(column, CardTone.SURFACE, paddingDp = Space.XS)
        filesRow = ui.row(other, Icon.FILE, "Use APK files",
            "Patch Discord's APK files, or one .apks, .xapk or .apkm bundle, that you downloaded", ui.chevron()) {
            if (!State.busy) showPatchOptions(null, REQUEST_OPTIONS_FILES)
        }.view.apply { tag = TAG_BUSY_SENSITIVE }
        ui.body(column, "Rooted phones can use the loader module in LSPosed or Vector instead.", secondary = true,
            type = Type.CAPTION, top = Space.S).setPadding(dp(Space.XS), 0, dp(Space.XS), 0)
    }

    private fun box(parent: LinearLayout): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        parent.addView(this, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
    }

    /** The run's card: the timeline, the collapsible live log and its buttons. Hidden until a run. */
    private fun buildRunCard() {
        ui.section(runBox, "Steps")
        val card = ui.card(runBox)
        timeline = TimelineView(ui)
        card.addView(timeline.view)
        ui.divider(card).apply { (layoutParams as LinearLayout.LayoutParams).topMargin = dp(Space.S) }
        logChevron = ui.icon(Icon.CHEVRON_DOWN, ui.c.onSurfaceVariant, 20)
        logRow = ui.row(card, Icon.LOGS, "Live log", null, logChevron) {
            showLog = !showLog
            renderLog()
        }.view.apply { setPadding(dp(Space.XS), dp(Space.S), dp(Space.XS), dp(Space.S)) }
        logBox = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = ui.shape(ui.c.surfaceVariant, Radius.MEDIUM)
            setPadding(dp(Space.M), dp(Space.M), dp(Space.M), dp(Space.M))
        }
        logText = ui.text("", Type.MONO, ui.c.onSurfaceVariant).apply { setTextIsSelectable(true) }
        logBox.addView(logText)
        ui.add(card, logBox, top = Space.XS)
        ui.buttons(card,
            ui.button("Copy log", ButtonStyle.TEXT, Icon.COPY, ::copyLog),
            ui.button("All logs", ButtonStyle.TEXT, Icon.LOGS) { openTab(Tab.LOGS) },
            top = Space.XS)
        runBox.visibility = View.GONE
    }

    // ---------------------------------------------------------------- rendering

    private fun renderStatus() {
        if (!::cardsBox.isInitialized) return
        val snap = snapshot ?: return
        versionText.text = "Manager ${ManagerDialogs.appVersion(this)} · loader ${snap.bundledLoader?.version ?: "missing"}"
        renderBanner()
        heroKey = null
        renderHero()
        renderCards(snap)
        renderProgress()
    }

    /** A warning at the top while something the manager can't install without is missing. */
    private fun renderBanner() {
        bannerBox.removeAllViews()
        if (snapshot?.cutOff == true && !State.busy) {
            ui.banner(bannerBox, Tone.WARNING, "The last run was cut off", "The manager was closed before it was done. " +
                "You can start again. If it happens when you switch apps, keep the manager open or " +
                "turn off battery optimisation for it (Settings › Permissions).")
        }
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
        ui.banner(bannerBox, Tone.WARNING, "Finish setting up", "Android needs your permission for the manager to install apps.",
            ui.button("Open checklist", ButtonStyle.PRIMARY, Icon.SHIELD) {
                startActivity(Intent(this, PermissionsActivity::class.java))
            })
    }

    private fun hero(snap: Snapshot): Hero = HomeHero.decide(
        busy = State.busy,
        pendingPackage = snap.pending?.packageName,
        official = snap.official,
        target = snap.target,
        targetState = snap.targetState,
        beside = snap.choices.besideOfficial,
        separatePackage = snap.choices.separatePackage.trim(),
        bundledLoader = snap.bundledLoader,
    )

    /** The main action card. Rebuilt only when what it offers changes; the status updates in place. */
    private fun renderHero() {
        val snap = snapshot ?: return
        val hero = hero(snap)
        if (hero == heroKey) {
            heroStatus?.text = State.status.ifEmpty { hero.line }
            heroBar?.let { bar ->
                bar.isIndeterminate = State.percent < 0
                if (State.percent >= 0) bar.progress = State.percent
            }
            return
        }
        heroKey = hero
        heroBox.removeAllViews()
        heroStatus = null
        heroBar = null
        val card = ui.card(heroBox, CardTone.PRIMARY, paddingDp = Space.XL - Space.XS)
        val head = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val icon = when (hero.kind) {
            HeroKind.WORKING -> Icon.CLOCK
            HeroKind.INSTALL_READY, HeroKind.INSTALL, HeroKind.GET_DISCORD -> Icon.DOWNLOAD
            HeroKind.INSTALL_SEPARATE -> Icon.ADD
            HeroKind.UPDATE_LOADER -> Icon.UPDATE
            HeroKind.UP_TO_DATE -> Icon.CHECK
            HeroKind.REINSTALL -> Icon.WARNING
        }
        head.addView(ui.iconBadge(icon, ui.c.primary, ui.c.onPrimary, 44, 24))
        head.addView(ui.text(hero.title, Type.TITLE, ui.c.onPrimaryContainer).apply {
            setPadding(dp(Space.M), 0, 0, 0)
            isAccessibilityHeading = true
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        card.addView(head)
        val line = ui.text(if (hero.kind == HeroKind.WORKING) State.status.ifEmpty { hero.line } else hero.line,
            Type.BODY, ui.c.onPrimaryContainer)
        ui.add(card, line, top = Space.M)
        if (hero.kind == HeroKind.WORKING) {
            heroStatus = line
            val bar = ui.progress().apply {
                progressBackgroundTintList = android.content.res.ColorStateList.valueOf(ui.alpha(ui.c.onPrimaryContainer, 0.15f))
                isIndeterminate = State.percent < 0
                if (State.percent >= 0) progress = State.percent
            }
            ui.add(card, bar, top = Space.M)
            heroBar = bar
            ui.body(card, "You can leave the manager: the notification shows the progress.", type = Type.CAPTION, top = Space.S)
                .setTextColor(ui.c.onPrimaryContainer)
        }
        val primary = hero.action?.let { label ->
            busySensitive(ui.button(label, ButtonStyle.PRIMARY, if (hero.kind == HeroKind.UP_TO_DATE) Icon.OPEN else null) {
                heroAction(hero, snap)
            })
        }
        val secondary: Button? = when (hero.kind) {
            HeroKind.INSTALL_READY, HeroKind.UP_TO_DATE -> busySensitive(ui.button("Patch again", ButtonStyle.TEXT) {
                startFromInstalled()
            })
            HeroKind.GET_DISCORD -> busySensitive(ui.button("Use APK files", ButtonStyle.TEXT) {
                showPatchOptions(null, REQUEST_OPTIONS_FILES)
            })
            else -> null
        }
        if (primary != null || secondary != null) ui.buttons(card, primary, secondary, top = Space.L)
        Motion.fadeIn(card)
    }

    private fun heroAction(hero: Hero, snap: Snapshot) {
        when (hero.kind) {
            HeroKind.WORKING -> Unit
            HeroKind.INSTALL_READY -> continueInstall()
            HeroKind.GET_DISCORD -> openPlayStore()
            HeroKind.UP_TO_DATE -> (snap.target ?: snap.official)?.let { openApp(it.packageName) }
            HeroKind.INSTALL, HeroKind.INSTALL_SEPARATE, HeroKind.UPDATE_LOADER, HeroKind.REINSTALL -> startFromInstalled()
        }
    }

    /** One card per installed Discord. */
    private fun renderCards(snap: Snapshot) {
        cardsBox.removeAllViews()
        if (snap.apps.isEmpty()) {
            val card = ui.card(cardsBox, CardTone.OUTLINED)
            ui.empty(card, Icon.DOWNLOAD, "Discord isn't installed",
                "Install Discord from the Play Store, then come back. Or patch Discord's APK files with \"Use APK files\".",
                ui.button("Get Discord", ButtonStyle.TONAL, Icon.OPEN, ::openPlayStore))
            return
        }
        for (app in snap.apps) {
            val patchSource = app.info.packageName == snap.official?.packageName && !snap.choices.besideOfficial
            val model = HomeCards.card(app.info, app.state, snap.bundledLoader, patchSource, app.separate, app.label)
            val card = ui.card(cardsBox)
            val head = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                gravity = Gravity.CENTER_VERTICAL
            }
            val appIcon = snap.icons[app.info.packageName]
            head.addView(if (appIcon != null) ImageView(this).apply {
                setImageDrawable(appIcon)
                importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            } else ui.iconBadge(Icon.PLUGINS, ui.c.secondaryContainer, ui.c.onSecondaryContainer), LinearLayout.LayoutParams(dp(44), dp(44)))
            val names = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(dp(Space.M), 0, 0, 0)
            }
            names.addView(ui.text(model.title, Type.TITLE_SMALL, ui.c.onSurface))
            names.addView(ui.text(model.versionLine, Type.CAPTION, ui.c.onSurfaceVariant))
            head.addView(names, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            card.addView(head)

            val chips = mutableListOf<View>()
            chips += when (model.badge) {
                null -> ui.chip("Official")
                "Update available" -> ui.chip("Update available", Tone.WARNING, Icon.UPDATE)
                "Fushicho" -> ui.chip("Fushicho", Tone.SUCCESS, Icon.CHECK)
                else -> ui.chip(model.badge)
            }
            if (model.separate) chips += ui.chip("Separate app", Tone.PRIMARY)
            if (app.filesAccess) chips += ui.chip("Files access", Tone.NEUTRAL, Icon.FOLDER)
            ui.buttons(card, *chips.toTypedArray(), top = Space.M)
            ui.body(card, model.stateLine, top = Space.M)
            app.info.embeddedLoader?.let { loader ->
                val update = Versions.loaderUpdate(loader, snap.bundledLoader).offered
                ui.body(card, HomeCards.loaderLine(snap.bundledLoader, loader), secondary = true, type = Type.CAPTION)
                    .apply { if (update) setTextColor(ui.c.warning) }
            }
            val primary = model.primary?.let { label ->
                busySensitive(ui.button(label, ButtonStyle.TONAL, if (label == "Update loader") Icon.UPDATE else null) {
                    if (model.separate) showPatchOptions(true, REQUEST_OPTIONS_INSTALLED) else startFromInstalled()
                })
            }
            val open = if (model.canOpen) ui.button("Open", ButtonStyle.OUTLINED, Icon.OPEN) { openApp(model.packageName) } else null
            val remove = if (model.canUninstall) {
                busySensitive(ui.button("Uninstall", ButtonStyle.DANGER, Icon.UNINSTALL) { uninstallApp(model.packageName, model.title) })
            } else null
            ui.buttons(card, primary, open, remove, top = Space.L)
        }
    }

    /** Marks a button that starts work: it is disabled while a run is going. */
    private fun <T : View> busySensitive(b: T): T = b.apply {
        tag = TAG_BUSY_SENSITIVE
        isEnabled = !State.busy
    }

    /** Cheap: called for every log line. */
    private fun renderProgress() {
        if (!::runBox.isInitialized) return
        val busy = State.busy
        setBusyEnabled(cardsBox, !busy)
        setBusyEnabled(heroBox, !busy)
        filesRow.isEnabled = !busy
        filesRow.alpha = if (busy) 0.38f else 1f
        renderHero()
        val hasRun = busy || State.steps != null
        if (hasRun && runBox.visibility != View.VISIBLE) {
            runBox.visibility = View.VISIBLE
            Motion.fadeIn(runBox, rise = ui.dpf(12f))
        } else if (!hasRun) {
            runBox.visibility = View.GONE
        }
        renderSteps()
        renderResult()
        renderLog()
    }

    private fun renderLog() {
        if (!::logBox.isInitialized) return
        logBox.visibility = if (showLog) View.VISIBLE else View.GONE
        logChevron.setImageDrawable(dev.fushicho.manager.ui.IconDrawable(if (showLog) Icon.CHEVRON_UP else Icon.CHEVRON_DOWN,
            ui.c.onSurfaceVariant, dp(20)))
        logRow.contentDescription = if (showLog) "Live log, shown. Tap to hide" else "Live log, hidden. Tap to show"
        if (showLog) logText.text = State.logText().ifEmpty { "(empty)" }
    }

    /** The end of a run: success with Open Discord, failure with Share log, or the last message. */
    private fun renderResult() {
        val busy = State.busy
        val outcome = State.outcome
        val status = State.status
        val key = Triple(busy, outcome, status)
        if (key == resultKey) return
        resultKey = key
        resultBox.removeAllViews()
        if (busy || status.isEmpty()) return
        when (outcome) {
            RunOutcome.INSTALLED -> {
                val pkg = State.installedPackage
                ui.banner(resultBox, Tone.SUCCESS, "Fushicho is installed", status).also { card ->
                    ui.buttons(card,
                        pkg?.let { ui.button("Open Discord", ButtonStyle.PRIMARY, Icon.OPEN) { openApp(it) } },
                        ui.button("Share log", ButtonStyle.TEXT, Icon.SHARE, ::shareNewestLog))
                    Motion.fadeIn(card, rise = ui.dpf(12f))
                }
            }
            RunOutcome.FAILED -> ui.banner(resultBox, Tone.ERROR, "That didn't work", status).also { card ->
                ui.buttons(card,
                    ui.button("Share log", ButtonStyle.PRIMARY, Icon.SHARE, ::shareNewestLog),
                    ui.button("Help", ButtonStyle.TEXT, Icon.HELP) { startActivity(Intent(this, HelpActivity::class.java)) })
                Motion.fadeIn(card, rise = ui.dpf(12f))
            }
            RunOutcome.CANCELLED -> ui.banner(resultBox, Tone.NEUTRAL, "Cancelled", status)
            else -> ui.banner(resultBox, Tone.NEUTRAL, null, status)
        }
    }

    /** Shares the newest saved install log (the run that just ended). */
    private fun shareNewestLog() {
        val app = applicationContext
        Io.executor.execute {
            val store = RunRecorder.store(app)
            val newest = runCatching { store.list().firstOrNull() }.getOrNull()
            val text = newest?.let { runCatching { store.read(it.id) }.getOrNull() }
            onUi {
                if (newest == null || text == null) toast("No install log was saved.")
                else ManagerDialogs.shareText(this, "Install log ${newest.started ?: newest.id}", text)
            }
        }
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

    private fun renderSteps() {
        if (!::timeline.isInitialized) return
        timeline.bind(State.steps, if (State.busy) State.percent else -1)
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
        private const val REQUEST_OPTIONS_INSTALLED = 4
        private const val REQUEST_OPTIONS_FILES = 5
        private const val KEY_AWAITING_PERMISSION = "awaitingInstallPermission"
        private const val KEY_SHOW_LOG = "showLog"
        private const val KEY_INSTALL_WHEN_BACK = "installWhenBack"
        private const val TAG_BUSY_SENSITIVE = "busySensitive"
        private val EXECUTOR = Executors.newSingleThreadExecutor()
        private val STATUS_EXECUTOR = Executors.newSingleThreadExecutor()
        private const val TOS_NOTE = "\n\nClient mods break Discord's Terms of Service; accounts can be banned."
    }
}
