// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.IntentSender
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Build
import java.io.File

/**
 * Installs and uninstalls with [PackageInstaller]. Results come back as an Intent to [MainActivity]
 * (the pattern of Android's own ApiDemos "InstallApkSessionApi" sample); the activity shows the
 * system confirmation when the status is STATUS_PENDING_USER_ACTION.
 */
object PackageOps {
    const val ACTION_INSTALL_RESULT = "dev.fushicho.manager.INSTALL_RESULT"
    const val ACTION_UNINSTALL_RESULT = "dev.fushicho.manager.UNINSTALL_RESULT"
    const val EXTRA_TARGET = "dev.fushicho.manager.TARGET"

    /** Set on an uninstall that is the first half of "replace Discord with the patched one". */
    const val EXTRA_THEN_INSTALL = "dev.fushicho.manager.THEN_INSTALL"

    /** Writes every APK into one session (base and splits must be installed together) and commits it. */
    fun install(context: Context, packageName: String, apks: List<File>) {
        val installer = context.packageManager.packageInstaller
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
        val intent = Intent(context, MainActivity::class.java)
            .setAction(action)
            .putExtra(EXTRA_TARGET, target)
            .putExtra(EXTRA_THEN_INSTALL, thenInstall)
        // The installer adds the status extras, so the PendingIntent must be mutable (explicit, so
        // allowed on Android 14+).
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or
            (if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) PendingIntent.FLAG_MUTABLE else 0)
        return PendingIntent.getActivity(context, requestCode, intent, flags).intentSender
    }

    /** The system confirmation screen carried by a STATUS_PENDING_USER_ACTION result. */
    fun confirmationIntent(result: Intent): Intent? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            result.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
        } else {
            @Suppress("DEPRECATION")
            result.getParcelableExtra(Intent.EXTRA_INTENT)
        }
}
