package com.tanah.daily929.dev.reminders

import com.tanah.daily929.dev.calendar.LearningDateResolver
import com.tanah.daily929.dev.catalog.LearningDay
import com.tanah.daily929.dev.catalog.LearningDayStatus
import com.tanah.daily929.dev.links.AppLink
import java.util.Calendar
import java.util.TimeZone

internal data class DailyReminder(
    val perekId: Int,
    val notifyAt: Long,
    val expiresAt: Long,
) {
    val notificationId: Int get() = NOTIFICATION_ID_BASE + perekId
    val path: String get() = "/929/$perekId"
    val expiry: Expiry get() = Expiry(notificationId, expiresAt)

    fun isDue(now: Long): Boolean = now in notifyAt until expiresAt

    data class Expiry(val notificationId: Int, val expiresAt: Long) {
        val tag: String get() = expiresAt.toString()
    }

    companion object {
        private const val NOTIFICATION_ID_BASE = 420_000
        val NOTIFICATION_IDS = (NOTIFICATION_ID_BASE + 1)..(NOTIFICATION_ID_BASE + AppLink.LAST_PEREK_ID)
    }
}

internal object DailyReminderPlan {
    const val MAX_REMINDERS = 48
    private const val SCAN_DAYS = 160
    private const val MORNING_HOUR = 10
    private val jerusalem = TimeZone.getTimeZone(LearningDateResolver.JERUSALEM_TIMEZONE_ID)
    private val jerusalemOffset = LearningDateResolver.TimezoneOffsetSource { jerusalem.getOffset(it).toLong() }

    fun build(
        now: Long,
        deviceZone: TimeZone,
        resolveDay: (Int) -> LearningDay,
        excludedPerekIds: Set<Int> = emptySet(),
    ): List<DailyReminder> {
        val localDate = Calendar.getInstance(deviceZone).apply { timeInMillis = now }
        val seen = excludedPerekIds.toMutableSet()
        return (0 until SCAN_DAYS).asSequence()
            .map { offset ->
                (localDate.clone() as Calendar).apply {
                    add(Calendar.DAY_OF_MONTH, offset)
                    set(Calendar.HOUR_OF_DAY, MORNING_HOUR)
                    set(Calendar.MINUTE, 0)
                    set(Calendar.SECOND, 0)
                    set(Calendar.MILLISECOND, 0)
                }.timeInMillis
            }
            .filter { it > now }
            .mapNotNull { occurrence(it, resolveDay) }
            .filter { seen.add(it.perekId) }
            .take(MAX_REMINDERS)
            .toList()
    }

    private fun occurrence(notifyAt: Long, resolveDay: (Int) -> LearningDay): DailyReminder? {
        val date = LearningDateResolver.learningHebrewDate(notifyAt, jerusalemOffset)
        val day = resolveDay(date.toDateNumber())
        val perekId = day.perekId?.takeIf { day.status == LearningDayStatus.STUDY } ?: return null
        val expiresAt = LearningDateResolver.nextLearningDateChangeUtcMillis(notifyAt, jerusalemOffset)
        return DailyReminder(perekId, notifyAt, expiresAt)
    }
}
