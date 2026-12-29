package com.tanah.daily929.dev.reminders

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.util.Log
import androidx.annotation.RequiresApi
import androidx.core.app.AlarmManagerCompat
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import com.tanah.daily929.dev.MainActivity
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore
import com.tanah.daily929.dev.shell.CatalogLanePayload
import java.util.TimeZone
import java.util.concurrent.Executors

internal class DailyReminderScheduler(context: Context, preferenceStore: PreferenceKeyValueStore? = null) {
    private val app = context.applicationContext
    private val store = AndroidPreferenceKeyValueStore(app)
    private val alarms = checkNotNull(app.getSystemService(AlarmManager::class.java))
    private val notifications = checkNotNull(app.getSystemService(NotificationManager::class.java))
    private val alarmIntent get() = Intent(app, DailyReminderReceiver::class.java).setAction(ACTION_DELIVER)

    val preferences = DailyReminderPreferences(preferenceStore ?: store) {
        store.contains(DailyReminderPreferences.DAILY_PEREK_KEY)
    }
    private val window = DailyReminderWindow(store, preferences, object : DailyReminderWindow.Alarms {
        override val hasNotificationTimeout: Boolean get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
        override fun canNotify() = this@DailyReminderScheduler.canNotify()
        override fun arm(reminder: DailyReminder, source: String) {
            val intent = alarmIntent
                .putExtra(EXTRA_PEREK, reminder.perekId)
                .putExtra(EXTRA_TIME, reminder.notifyAt)
                .putExtra(EXTRA_SOURCE, source)
            scheduleAlarm(intent, reminder.notificationId, reminder.notifyAt)
        }
        override fun disarm(reminder: DailyReminder) = cancelAlarm(reminder)
        override fun post(reminder: DailyReminder, source: String, now: Long) = postNotification(reminder, source, now)
        override fun armExpiry(expiry: DailyReminder.Expiry) {
            val intent = Intent(app, DailyReminderReceiver::class.java)
                .setAction(ACTION_EXPIRE)
                .putExtra(EXTRA_ID, expiry.notificationId)
                .putExtra(EXTRA_TIME, expiry.expiresAt)
            scheduleAlarm(intent, expiry.notificationId, expiry.expiresAt)
        }

        override fun cancelNotification(expiry: DailyReminder.Expiry) =
            notifications.cancel(expiry.tag, expiry.notificationId)
        override fun clearNotifications() = cancelNotifications()
    })

    fun canNotify(): Boolean {
        val permissionGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
            ContextCompat.checkSelfPermission(app, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        val channelEnabled = Build.VERSION.SDK_INT < Build.VERSION_CODES.O || createAndCheckChannel()
        return permissionGranted && channelEnabled && notifications.areNotificationsEnabled()
    }

    @RequiresApi(Build.VERSION_CODES.O)
    private fun createAndCheckChannel(): Boolean {
        val channel = NotificationChannel(
            CHANNEL,
            app.getString(R.string.daily_reminder_label),
            NotificationManager.IMPORTANCE_DEFAULT,
        )
        notifications.createNotificationChannel(channel)
        return notifications.getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE
    }

    fun refresh(load: () -> CatalogLanePayload, finished: () -> Unit = {}) = runInOrder(finished) {
        window.refresh(load, TimeZone.getDefault())
    }

    fun deliver(intent: Intent, load: () -> CatalogLanePayload, finished: () -> Unit) = runInOrder(finished) {
        val delivery = DailyReminderWindow.Delivery(
            intent.getIntExtra(EXTRA_PEREK, 0),
            intent.getLongExtra(EXTRA_TIME, 0L),
            intent.getStringExtra(EXTRA_SOURCE),
        )
        window.deliver(delivery, load, TimeZone.getDefault())
    }

    fun expire(intent: Intent, finished: () -> Unit) = runInOrder(finished) {
        window.expire(DailyReminder.Expiry(intent.getIntExtra(EXTRA_ID, 0), intent.getLongExtra(EXTRA_TIME, 0L)))
    }

    private fun postNotification(reminder: DailyReminder, source: String, now: Long) {
        val open = Intent(
            Intent.ACTION_VIEW,
            "https://xn--febl3a.co.il${reminder.path}".toUri(),
            app,
            MainActivity::class.java,
        ).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP)
        val tap = PendingIntent.getActivity(app, reminder.notificationId, open, PendingIntent.FLAG_IMMUTABLE)
        val notification = NotificationCompat.Builder(app, CHANNEL)
            .setSmallIcon(R.drawable.notification_book)
            .setContentTitle(app.getString(R.string.daily_reminder_title))
            .setContentText(app.getString(R.string.daily_reminder_body, source))
            .setTimeoutAfter(reminder.expiresAt - now)
            .setAutoCancel(true)
            .setContentIntent(tap)
            .build()
        val tag = reminder.expiry.tag.takeIf { Build.VERSION.SDK_INT < Build.VERSION_CODES.O }
        notifications.notify(tag, reminder.notificationId, notification)
    }

    private fun scheduleAlarm(intent: Intent, id: Int, at: Long) {
        val pending = PendingIntent.getBroadcast(
            app,
            id,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O && intent.action == ACTION_EXPIRE) {
            AlarmManagerCompat.setExactAndAllowWhileIdle(alarms, AlarmManager.RTC_WAKEUP, at, pending)
        } else {
            alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending)
        }
    }

    private fun cancelAlarm(reminder: DailyReminder) {
        val pending = PendingIntent.getBroadcast(
            app,
            reminder.notificationId,
            alarmIntent,
            PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
        )
        if (pending != null) {
            alarms.cancel(pending)
            pending.cancel()
        }
    }

    private fun cancelNotifications() {
        notifications.activeNotifications
            .filter { it.id in DailyReminder.NOTIFICATION_IDS }
            .forEach { notifications.cancel(it.tag, it.id) }
    }

    private fun runInOrder(finished: () -> Unit, work: () -> Unit) {
        worker.execute {
            try {
                work()
            } catch (failure: SqliteAccessException) {
                Log.w(TAG, "Could not read the bundled reminder schedule", failure)
            } catch (failure: SecurityException) {
                Log.w(TAG, "Daily reminder reconciliation failed", failure)
            } finally {
                finished()
            }
        }
    }

    companion object {
        const val ACTION_DELIVER = "com.tanah.daily929.action.DELIVER_DAILY_PEREK"
        const val ACTION_EXPIRE = "com.tanah.daily929.action.EXPIRE_DAILY_PEREK"
        private const val CHANNEL = "daily_perek_local"
        private const val TAG = "DailyPerekReminder"
        private const val EXTRA_PEREK = "perek"
        private const val EXTRA_ID = "id"
        private const val EXTRA_TIME = "time"
        private const val EXTRA_SOURCE = "source"
        private val worker = Executors.newSingleThreadExecutor()
    }
}
