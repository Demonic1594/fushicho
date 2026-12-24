// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.app.PendingIntent
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentSender
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import dev.fushicho.manager.core.InstallSessions
import dev.fushicho.manager.core.ResultGuard
import java.io.File

/**
 * Installs and uninstalls with [PackageInstaller]. Results come back as an Intent to the
 * NON-exported activity-alias [RESULT_ALIAS] of [MainActivity] (the pattern of Android's own
 * ApiDemos "InstallApkSessionApi" sample); the activity shows the system confirmation when the
 * status is STATUS_PENDING_USER_ACTION.
 *
 * MainActivity itself is exported (it is the launcher), so a result is only trusted when it came
 * in through the alias AND carries the nonce of a request this manager made ([isOurResult]), and
 * a confirmation Intent is only started when it resolves to the system package installer
 * ([trustedConfirmation]). See [ResultGuard].
 */
object PackageOps {
    const val ACTION_INSTALL_RESULT = "dev.fushicho.manager.INSTALL_RESULT"
    const val ACTION_UNINSTALL_RESULT = "dev.fushicho.manager.UNINSTALL_RESULT"
    const val EXTRA_TARGET = "dev.fushicho.manager.TARGET"
    private const val EXTRA_NONCE = "dev.fushicho.manager.NONCE"

    /** activity-alias in AndroidManifest.xml, exported="false": only this app's PendingIntents reach it. */
    const val RESULT_ALIAS = "dev.fushicho.manager.InstallResult"

    /** Set on an uninstall that is the first half of "replace Discord with the patched one". */
    const val EXTRA_THEN_INSTALL = "dev.fushicho.manager.THEN_INSTALL"

    private const val PREFS = "package_ops"
    private const val KEY_NONCES = "nonces"

    /**
     * Abandons this app's own PackageInstaller sessions left over from earlier attempts (a crash or
     * a killed process can leave one open, holding a copy of Discord's APKs). getMySessions() only
     * returns sessions this app created. Committed sessions are left alone: one of them may be the
     * install the user is confirming in Android's dialog right now (for example after the manager's
     * process was restarted), and Android itself cleans up committed sessions when they end. See
     * [InstallSessions.isStale]. Returns how many were abandoned.
     */
    fun abandonStaleSessions(context: Context): Int {
        val installer = context.packageManager.packageInstaller
        var n = 0
        for (session in runCatching { installer.mySessions }.getOrDefault(emptyList())) {
            val committed = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && session.isCommitted
            if (!InstallSessions.isStale(Build.VERSION.SDK_INT, committed)) continue
            if (runCatching { installer.abandonSession(session.sessionId) }.isSuccess) n++
        }
        return n
    }

    /**
     * Writes every APK into one session (base and splits must be installed together) and commits it.
     * Stale sessions of earlier attempts are abandoned first; returns how many.
     */
    fun install(context: Context, packageName: String, apks: List<File>): Int {
        val installer = context.packageManager.packageInstaller
        val abandoned = abandonStaleSessions(context)
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(packageName)
            setSize(apks.sumOf { it.length() })
            setInstallReason(PackageManager.INSTALL_REASON_USER)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                // Only takes effect for updates of an app this manager installed; first installs still ask.
                setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            }
        }
        val sessionId = installer.createSession(params)
        try {
            installer.openSession(sessionId).use { session ->
                for (apk in apks) {
                    apk.inputStream().use { input ->
                        session.openWrite(apk.name, 0, apk.length()).use { out ->
                            input.copyTo(out, 1 shl 16)
                            session.fsync(out)
                        }
                    }
                }
                session.commit(resultSender(context, ACTION_INSTALL_RESULT, packageName, sessionId, thenInstall = false))
            }
        } catch (e: Exception) {
            runCatching { installer.abandonSession(sessionId) }
            throw e
        }
        return abandoned
    }

    /** Asks Android to uninstall [packageName]; the user confirms in a system dialog. */
    fun uninstall(context: Context, packageName: String, thenInstall: Boolean) {
        context.packageManager.packageInstaller.uninstall(
            packageName,
            resultSender(context, ACTION_UNINSTALL_RESULT, packageName, packageName.hashCode(), thenInstall),
        )
    }

    private fun resultSender(
        context: Context,
        action: String,
        target: String,
        requestCode: Int,
        thenInstall: Boolean,
    ): IntentSender {
        val intent = Intent(action)
            .setComponent(ComponentName(context.packageName, RESULT_ALIAS))
            .putExtra(EXTRA_TARGET, target)
            .putExtra(EXTRA_THEN_INSTALL, thenInstall)
            .putExtra(EXTRA_NONCE, issueNonce(context))
        // The installer adds the status extras, so on Android 12+ the PendingIntent must be
        // FLAG_MUTABLE (allowed on Android 14+ because the Intent is explicit). Before Android 12
        // PendingIntents are mutable by default.
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
            (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0)
        return PendingIntent.getActivity(context, requestCode, intent, flags).intentSender
    }

    /** A new nonce, saved (synchronously, so it survives process death) before the request starts. */
    private fun issueNonce(context: Context): String {
        val nonce = ResultGuard.newNonce()
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        synchronized(this) {
            prefs.edit().putString(KEY_NONCES, ResultGuard.withNonce(prefs.getString(KEY_NONCES, null), nonce)).commit()
        }
        return nonce
    }

    /** Call with a final result (not "waiting for the user"): the same result isn't accepted again. */
    fun finish(context: Context, result: Intent) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        synchronized(this) {
            val left = ResultGuard.withoutNonce(prefs.getString(KEY_NONCES, null), result.getStringExtra(EXTRA_NONCE))
            prefs.edit().putString(KEY_NONCES, left).commit()
        }
    }

    /**
     * True only for a PackageInstaller result of a request this manager made: it came in through
     * the non-exported [RESULT_ALIAS] and carries the nonce of a request that has no final result yet.
     */
    fun isOurResult(context: Context, intent: Intent): Boolean {
        if (intent.action != ACTION_INSTALL_RESULT && intent.action != ACTION_UNINSTALL_RESULT) return false
        val component = intent.component ?: return false
        if (component.packageName != context.packageName || component.className != RESULT_ALIAS) return false
        val saved = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY_NONCES, null)
        return ResultGuard.isWaitingFor(saved, intent.getStringExtra(EXTRA_NONCE))
    }

    /** The system confirmation screen carried by a STATUS_PENDING_USER_ACTION result. */
    fun confirmationIntent(result: Intent): Intent? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            result.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            result.getParcelableExtra(Intent.EXTRA_INTENT)
        }

    /**
     * [confirmation], pinned to an activity of the system package installer that handles it, or
     * null if no such activity does. (The uninstall confirmation is an implicit Intent, so another
     * app's matching activity is skipped rather than shown in a chooser.) URI-grant flags are
     * removed: the installer's confirmation never needs them.
     */
    @Suppress("DEPRECATION") // int-flag overloads are deprecated on API 33+ but work on every version we support.
    fun trustedConfirmation(pm: PackageManager, confirmation: Intent): Intent? {
        val installers = systemInstallers(pm)
        val activity = pm.queryIntentActivities(confirmation, PackageManager.MATCH_DEFAULT_ONLY)
            .mapNotNull { it.activityInfo }
            .firstOrNull {
                val isSystem = (it.applicationInfo.flags and ApplicationInfo.FLAG_SYSTEM) != 0
                ResultGuard.isTrustedConfirmation(it.packageName, isSystem, installers)
            } ?: return null
        return Intent(confirmation)
            .setComponent(ComponentName(activity.packageName, activity.name))
            .apply { removeFlags(URI_GRANT_FLAGS) }
    }

    private const val URI_GRANT_FLAGS = Intent.FLAG_GRANT_READ_URI_PERMISSION or
        Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
        Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or
        Intent.FLAG_GRANT_PREFIX_URI_PERMISSION

    /**
     * The system apps that handle install and uninstall requests (the platform package installer,
     * and its uninstaller where that is a separate app). Visible through <queries> in the manifest.
     */
    @Suppress("DEPRECATION") // ACTION_INSTALL_PACKAGE is only used to find the installer, never started.
    private fun systemInstallers(pm: PackageManager): Set<String> {
        val probes = listOf(
            Intent(Intent.ACTION_INSTALL_PACKAGE)
                .setDataAndType(Uri.parse("content://dev.fushicho.manager/probe.apk"), "application/vnd.android.package-archive"),
            Intent(Intent.ACTION_UNINSTALL_PACKAGE, Uri.fromParts("package", "com.discord", null)),
        )
        return probes.flatMap { pm.queryIntentActivities(it, PackageManager.MATCH_SYSTEM_ONLY) }
            .mapNotNull { it.activityInfo }
            .filter { (it.applicationInfo.flags and ApplicationInfo.FLAG_SYSTEM) != 0 }
            .map { it.packageName }
            .toSet()
    }
}
