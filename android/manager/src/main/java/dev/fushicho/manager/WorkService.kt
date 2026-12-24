// SPDX-License-Identifier: GPL-3.0-or-later
package dev.fushicho.manager

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.util.Log
import dev.fushicho.manager.core.BackgroundRules
import dev.fushicho.manager.core.ProgressThrottle
import dev.fushicho.manager.core.ResultNotice
import dev.fushicho.manager.core.RunOutcome
import dev.fushicho.manager.core.StepId

/**
 * Keeps the manager's process at foreground priority while it patches and installs, so Android
 * doesn't kill it when the user switches apps (LSPatch can take minutes on a large Discord).
 *
 * The work itself runs on MainActivity's executor; this service only holds the foreground state and
 * shows the progress notification, then posts a result notification if the manager isn't on screen.
 *
 * Type `dataSync` ("local file processing", per the Android docs). On Android 15 a dataSync service
 * may run 6 hours in 24 while the app is in the background, far more than a patch takes; if the
 * limit is ever reached, [onTimeout] stops the service and the job carries on without it. If the
 * system refuses the foreground start ([android.app.ForegroundServiceStartNotAllowedException], an
 * IllegalStateException), the job also just carries on.
 *
 * Started with startService (not startForegroundService) while the activity is visible, so there is
 * no deadline to call startForeground and nothing crashes when it is refused.
 */
class WorkService : Service() {
    private val main = Handler(Looper.getMainLooper())
    private val listener: () -> Unit = { main.post(::update) }
    private val throttle = ProgressThrottle()
    private var foreground = false
    private var finished = false
    private var lastStartId = 0

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        Notifications.ensureChannels(this)
        State.addListener(listener)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        lastStartId = startId
        if (!State.busy) {
            stopSelfResult(startId)
            return START_NOT_STICKY
        }
        finished = false // a new job (for example the install after the patch) reuses this instance
        if (!foreground) {
            val notification = Notifications.progress(this, State.status, State.percent)
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(Notifications.PROGRESS_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
                } else {
                    startForeground(Notifications.PROGRESS_ID, notification)
                }
                foreground = true
            } catch (e: Exception) {
                // ForegroundServiceStartNotAllowedException (Android 12+), a used-up dataSync quota
                // (Android 15+) or a SecurityException: work on without the foreground state.
                Log.w(TAG, "Couldn't start the foreground service", e)
                State.log("Note: Android didn't let the manager run in the foreground (${e.javaClass.simpleName}). " +
                    "Keep the manager open until it is done.")
                finished = true
                stopSelfResult(startId)
                return START_NOT_STICKY
            }
        }
        update()
        return START_NOT_STICKY
    }

    private fun update() {
        if (finished) return
        if (!State.busy) {
            finish()
            return
        }
        if (foreground && throttle.shouldUpdate(State.status, State.percent)) {
            Notifications.manager(this)?.notify(Notifications.PROGRESS_ID, Notifications.progress(this, State.status, State.percent))
        }
    }

    private fun finish() {
        finished = true
        if (foreground) stopForeground(STOP_FOREGROUND_REMOVE)
        foreground = false
        Notifications.postResultIfHidden(this)
        // Only stops if no newer start request came in meanwhile.
        stopSelfResult(lastStartId)
    }

    /**
     * The manager was swiped away (see [BackgroundRules.swipingAwayEndsRun]). If the user had
     * already confirmed, Android still installs; its result may not arrive any more, so Home checks
     * for that when it opens again ([dev.fushicho.manager.core.ReadyApks.wereInstalled]).
     */
    override fun onTaskRemoved(rootIntent: Intent?) {
        super.onTaskRemoved(rootIntent)
        if (!BackgroundRules.swipingAwayEndsRun(State.busy, State.installDialogOpen)) return
        val reason = "Android's install dialog was closed. The patched Discord is ready: tap \"Install\" to try again."
        State.steps?.fail(StepId.INSTALL, reason)
        State.end(reason, RunOutcome.CANCELLED)
        val app = applicationContext
        Io.executor.execute { RunRecorder.saveInstall(app, RunOutcome.CANCELLED) }
    }

    /**
     * Android 15+: the dataSync time limit was reached. The service must call stopSelf() within
     * seconds or the app crashes (RemoteServiceException), so it stops unconditionally: a
     * stopSelfResult(id) is ignored when a newer start request is still on its way.
     */
    override fun onTimeout(startId: Int, fgsType: Int) {
        State.log("Android stopped background work after its time limit; the patch continues while the manager is open.")
        finished = true
        if (foreground) stopForeground(STOP_FOREGROUND_REMOVE)
        foreground = false
        stopSelf()
    }

    override fun onDestroy() {
        State.removeListener(listener)
        super.onDestroy()
    }

    companion object {
        private const val TAG = "FushichoManager"

        /** Call while the manager is on screen, when a job starts. Never throws. */
        fun start(context: Context) {
            try {
                context.startService(Intent(context, WorkService::class.java))
            } catch (e: Exception) {
                // IllegalStateException when the app is already in the background.
                Log.w(TAG, "Couldn't start WorkService", e)
            }
        }
    }
}

object Notifications {
    const val PROGRESS_ID = 1
    const val RESULT_ID = 2
    private const val CHANNEL_PROGRESS = "progress"
    private const val CHANNEL_RESULT = "result"

    /** Non-exported alias of MainActivity: only this app's PendingIntents reach it. */
    const val OPEN_ALIAS = "dev.fushicho.manager.OpenFromNotification"
    const val ACTION_OPEN = "dev.fushicho.manager.OPEN"
    const val ACTION_INSTALL_PENDING = "dev.fushicho.manager.INSTALL_PENDING"

    fun manager(context: Context): NotificationManager? = context.getSystemService(NotificationManager::class.java)

    fun ensureChannels(context: Context) {
        val nm = manager(context) ?: return
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_PROGRESS, "Patching progress", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Shown while the manager patches and installs Discord"
                setShowBadge(false)
            }
        )
        nm.createNotificationChannel(
            NotificationChannel(CHANNEL_RESULT, "Results", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "When patching or installing finished while the manager was in the background"
            }
        )
    }

    fun progress(context: Context, text: String, percent: Int): Notification {
        val b = Notification.Builder(context, CHANNEL_PROGRESS)
            .setSmallIcon(android.R.drawable.stat_sys_download)
            .setContentTitle("Fushicho Manager is working")
            .setContentText(text.ifBlank { "Working…" })
            .setStyle(Notification.BigTextStyle().bigText(text.ifBlank { "Working…" }))
            .setProgress(100, percent.coerceIn(0, 100), percent < 0)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(Notification.CATEGORY_PROGRESS)
            .setContentIntent(openIntent(context, ACTION_OPEN))
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            b.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        }
        return b.build()
    }

    /** Posts "Patched, tap to install" / the failure, unless the manager is on screen. */
    fun postResultIfHidden(context: Context) {
        val outcome = State.outcome ?: return
        val nm = manager(context) ?: return
        if (!BackgroundRules.shouldPostResult(State.appVisible, nm.areNotificationsEnabled())) return
        val notice = ResultNotice.forOutcome(outcome, State.status)
        val n = Notification.Builder(context, CHANNEL_RESULT)
            .setSmallIcon(if (notice.opensInstall) android.R.drawable.stat_sys_download_done else android.R.drawable.stat_notify_error)
            .setContentTitle(notice.title)
            .setContentText(notice.text)
            .setStyle(Notification.BigTextStyle().bigText(notice.text))
            .setAutoCancel(true)
            .setContentIntent(openIntent(context, if (notice.opensInstall) ACTION_INSTALL_PENDING else ACTION_OPEN))
            .build()
        try {
            nm.notify(RESULT_ID, n)
        } catch (e: SecurityException) {
            // POST_NOTIFICATIONS was revoked in between: nothing to show.
        }
    }

    fun cancelResult(context: Context) {
        manager(context)?.cancel(RESULT_ID)
    }

    private fun openIntent(context: Context, action: String): PendingIntent {
        val intent = Intent(action).setComponent(ComponentName(context.packageName, OPEN_ALIAS))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(
            context, action.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }
}
