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
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.core.net.toUri
import com.tanah.daily929.dev.MainActivity
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.shell.CatalogLanePayload
import java.util.TimeZone
import java.util.concurrent.Executors

internal class DailyReminderScheduler(context: Context) {
    private val app = context.applicationContext
    private val store = AndroidPreferenceKeyValueStore(app)
    private val alarms = checkNotNull(app.getSystemService(AlarmManager::class.java))
    private val notifications = checkNotNull(app.getSystemService(NotificationManager::class.java))
    private val alarmIntent get() = Intent(app, DailyReminderReceiver::class.java).setAction(ACTION_DELIVER)

    val preferences = DailyReminderPreferences(store) { store.contains(DailyReminderPreferences.DAILY_PEREK_KEY) }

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
        val records = readRecords()
        if (!preferences.enabled || !preferences.canSchedule) {
            cancel(records, includeDelivered = true)
            writeRecords(emptyList())
        } else if (canNotify()) {
            val payload = load()
            val schedule = payload.schedule
            if (schedule != null) {
                val now = System.currentTimeMillis()
                val retained = records.filter {
                    it.reminder.isDue(now) || (it.delivered && now < it.reminder.expiresAt)
                }.takeLast(MAX_RETAINED)
                val future = DailyReminderPlan.build(
                    now,
                    TimeZone.getDefault(),
                    schedule::resolveDay,
                    retained.map { it.reminder.perekId }.toSet(),
                )
                cancel(records - retained.toSet(), includeDelivered = false)
                writeRecords(retained + future.map { ReminderRecord(it) })
                future.forEach { reminder ->
                    val source = payload.catalog?.perekSource(reminder.perekId) ?: reminder.perekId.toString()
                    scheduleAlarm(reminder, source)
                }
            }
        }
    }

    fun deliver(intent: Intent, finished: () -> Unit) = runInOrder(finished) {
        val perekId = intent.getIntExtra(EXTRA_PEREK, 0)
        val scheduledAt = intent.getLongExtra(EXTRA_TIME, 0L)
        val now = System.currentTimeMillis()
        val records = readRecords()
        val match = records.firstOrNull {
            it.reminder.perekId == perekId && it.reminder.notifyAt == scheduledAt && !it.delivered
        }
        val source = intent.getStringExtra(EXTRA_SOURCE)
        val canDeliver = preferences.enabled && preferences.canSchedule && canNotify()
        val due = match?.takeIf { it.reminder.isDue(now) }
        if (canDeliver && due != null && source != null) {
            post(due.reminder, source, now)
            writeRecords(records.map { if (it == due) it.copy(delivered = true) else it })
        }
    }

    private fun post(reminder: DailyReminder, source: String, now: Long) {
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
        notifications.notify(reminder.notificationId, notification)
    }

    private fun scheduleAlarm(reminder: DailyReminder, source: String) {
        val intent = alarmIntent
            .putExtra(EXTRA_PEREK, reminder.perekId)
            .putExtra(EXTRA_TIME, reminder.notifyAt)
            .putExtra(EXTRA_SOURCE, source)
        val pending = PendingIntent.getBroadcast(
            app,
            reminder.notificationId,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, reminder.notifyAt, pending)
    }

    private fun cancel(records: List<ReminderRecord>, includeDelivered: Boolean) {
        for (record in records) {
            val id = record.reminder.notificationId
            val pending = PendingIntent.getBroadcast(
                app,
                id,
                alarmIntent,
                PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
            )
            if (pending != null) {
                alarms.cancel(pending)
                pending.cancel()
            }
        }
        if (includeDelivered) {
            notifications.activeNotifications
                .filter { it.id in DailyReminder.NOTIFICATION_IDS }
                .forEach { notifications.cancel(it.tag, it.id) }
        }
    }

    private fun readRecords(): List<ReminderRecord> =
        store.getString(RECORDS_KEY, "").lineSequence().mapNotNull(ReminderRecord::decode).toList()

    private fun writeRecords(records: List<ReminderRecord>) =
        store.putString(RECORDS_KEY, records.joinToString("\n", transform = ReminderRecord::encode))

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

    private data class ReminderRecord(val reminder: DailyReminder, val delivered: Boolean = false) {
        fun encode(): String = with(reminder) { "$perekId,$notifyAt,$expiresAt,$delivered" }

        companion object {
            fun decode(line: String): ReminderRecord? {
                val fields = line.split(',')
                if (fields.size != FIELD_COUNT) {
                    return null
                }
                val (idText, notifyText, expiryText, delivered) = fields
                val id = idText.toIntOrNull()?.takeIf { it in 1..AppLink.LAST_PEREK_ID }
                val notifyAt = notifyText.toLongOrNull()
                val expiresAt = expiryText.toLongOrNull()?.takeIf { notifyAt != null && it > notifyAt }
                return if (id != null && notifyAt != null && expiresAt != null) {
                    ReminderRecord(DailyReminder(id, notifyAt, expiresAt), delivered.toBoolean())
                } else {
                    null
                }
            }

            private const val FIELD_COUNT = 4
        }
    }

    companion object {
        const val ACTION_DELIVER = "com.tanah.daily929.action.DELIVER_DAILY_PEREK"
        private const val CHANNEL = "daily_perek_local"
        private const val TAG = "DailyPerekReminder"
        private const val RECORDS_KEY = "reminder.native_occurrences"
        private const val MAX_RETAINED = 48
        private const val EXTRA_PEREK = "perek"
        private const val EXTRA_TIME = "time"
        private const val EXTRA_SOURCE = "source"
        private val worker = Executors.newSingleThreadExecutor()
    }
}
