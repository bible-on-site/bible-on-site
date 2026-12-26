package com.tanah.daily929.dev.reminders

import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore
import com.tanah.daily929.dev.shell.CatalogLanePayload
import java.util.TimeZone

internal class DailyReminderWindow(
    private val store: PreferenceKeyValueStore,
    private val preferences: DailyReminderPreferences,
    private val alarms: Alarms,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    interface Alarms {
        val hasNotificationTimeout: Boolean
        fun canNotify(): Boolean
        fun arm(reminder: DailyReminder, source: String)
        fun disarm(reminder: DailyReminder)
        fun post(reminder: DailyReminder, source: String, now: Long)
        fun armExpiry(expiry: DailyReminder.Expiry)
        fun cancelNotification(expiry: DailyReminder.Expiry)
        fun clearNotifications()
    }

    data class Delivery(val perekId: Int, val scheduledAt: Long, val source: String?)

    fun refresh(load: () -> CatalogLanePayload, zone: TimeZone) {
        val records = readRecords()
        if (!preferences.enabled || !preferences.canSchedule) {
            records.forEach { alarms.disarm(it.reminder) }
            alarms.clearNotifications()
            writeRecords(emptyList())
        } else if (alarms.canNotify()) {
            val payload = load()
            val schedule = payload.schedule
            if (schedule != null) {
                val now = clock()
                val retained = records.filter {
                    it.reminder.isDue(now) || (it.delivered && now < it.reminder.expiresAt)
                }.takeLast(MAX_RETAINED)
                val due = retained.filterNot { it.delivered }.map { it.reminder }
                val future = DailyReminderPlan.build(
                    now,
                    zone,
                    schedule::resolveDay,
                    retained.map { it.reminder.perekId }.toSet(),
                ).take(DailyReminderPlan.MAX_REMINDERS - due.size)
                (records - retained.toSet()).forEach { alarms.disarm(it.reminder) }
                writeRecords(retained + future.map { ReminderRecord(it) })
                (due + future).forEach { reminder ->
                    val source = payload.catalog?.perekSource(reminder.perekId) ?: reminder.perekId.toString()
                    alarms.arm(reminder, source)
                }
            }
        }
    }

    fun deliver(delivery: Delivery, load: () -> CatalogLanePayload, zone: TimeZone) {
        val now = clock()
        val records = readRecords()
        val match = records.firstOrNull {
            it.reminder.perekId == delivery.perekId && it.reminder.notifyAt == delivery.scheduledAt && !it.delivered
        }
        val canDeliver = preferences.enabled && preferences.canSchedule && alarms.canNotify()
        val due = match?.takeIf { it.reminder.isDue(now) }
        if (canDeliver && due != null && delivery.source != null) {
            val reminder = due.reminder
            alarms.post(reminder, delivery.source, now)
            if (!alarms.hasNotificationTimeout) {
                alarms.armExpiry(reminder.expiry)
            }
            writeRecords(records.map { if (it == due) it.copy(delivered = true) else it })
        }
        if (canDeliver && match != null && now >= match.reminder.notifyAt) {
            refresh(load, zone)
        }
    }

    fun expire(expiry: DailyReminder.Expiry) {
        if (clock() >= expiry.expiresAt && expiry.notificationId in DailyReminder.NOTIFICATION_IDS) {
            alarms.cancelNotification(expiry)
        }
    }

    private fun readRecords(): List<ReminderRecord> =
        store.getString(RECORDS_KEY, "").lineSequence().mapNotNull(ReminderRecord::decode).toList()

    private fun writeRecords(records: List<ReminderRecord>) =
        store.putString(RECORDS_KEY, records.joinToString("\n", transform = ReminderRecord::encode))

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

    private companion object {
        const val RECORDS_KEY = "reminder.native_occurrences"
        const val MAX_RETAINED = 48
    }
}
