package com.tanah.daily929.dev.reminders

import com.tanah.daily929.dev.calendar.HebrewCalendar
import com.tanah.daily929.dev.calendar.LearningDateResolver
import com.tanah.daily929.dev.catalog.LearningDay
import com.tanah.daily929.dev.catalog.LearningDayStatus
import com.tanah.daily929.dev.catalog.PerekScheduleLoader
import java.time.Instant
import java.time.LocalDate
import java.util.TimeZone
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Offline planning and delivery-window parity for daily reminders. */
class DailyReminderPlanTest {
    /** Only future study windows arm alarms, never review days or an inter-cycle gap. */
    @Test
    fun `schedules actual study days but skips elapsed mornings reviews and gaps`() {
        val schedule = PerekScheduleLoader.build(
            listOf(
                Triple(1, 1, dateNumber("2026-12-24").toString()),
                Triple(3, 1, dateNumber("2026-12-27").toString()),
                Triple(1, 2, dateNumber("2030-07-21").toString()),
            ),
        )
        val december = DailyReminderPlan.build(utc("2026-12-24T10:00:00Z"), utcZone, schedule::resolveDay)
        val july = DailyReminderPlan.build(utc("2030-07-17T21:00:00Z"), utcZone, schedule::resolveDay)

        assertEquals(listOf(3), december.map { it.perekId })
        assertEquals(utc("2026-12-27T10:00:00Z"), december.first().notifyAt)
        assertEquals(420_003, december.first().notificationId)
        assertEquals("/929/3", december.first().path)
        assertEquals(utc("2030-07-21T10:00:00Z"), july.first().notifyAt)
    }

    /** The device-local morning is matched to the study date at delivery, not the device civil date. */
    @Test
    fun `resolves the next Jerusalem day when a California morning falls after tzeit`() {
        val delivery = utc("2026-12-27T18:00:00Z")
        val reminder = DailyReminderPlan.build(
            utc("2026-12-27T17:59:59Z"),
            TimeZone.getTimeZone("America/Los_Angeles"),
            { date -> if (date == dateNumber("2026-12-28")) study(17) else none },
        ).single()
        val jerusalem = TimeZone.getTimeZone(LearningDateResolver.JERUSALEM_TIMEZONE_ID)
        val offset = LearningDateResolver.TimezoneOffsetSource { jerusalem.getOffset(it).toLong() }

        assertEquals(delivery, reminder.notifyAt)
        assertFalse(reminder.isDue(delivery - 1))
        assertTrue(reminder.isDue(delivery))
        assertTrue(reminder.isDue(reminder.expiresAt - 1))
        assertFalse(reminder.isDue(reminder.expiresAt))
        assertEquals(dateNumber("2026-12-28"), dateAt(reminder.expiresAt - 1, offset))
        assertEquals(dateNumber("2026-12-29"), dateAt(reminder.expiresAt, offset))
    }

    /** The rolling window is bounded and uses the first occurrence of each deterministic id. */
    @Test
    fun `keeps the earliest occurrence skips active ids and stops after 48 reminders`() {
        var resolved = 0
        val plan = DailyReminderPlan.build(
            utc("2026-12-24T09:00:00Z"),
            utcZone,
            { study(++resolved / 2 + 1) },
            excludedPerekIds = setOf(2),
        )

        assertEquals(48, plan.size)
        assertEquals(listOf(1) + (3..49), plan.map { it.perekId })
        assertEquals(utc("2026-12-24T10:00:00Z"), plan.first().notifyAt)
        assertEquals(utc("2026-12-27T10:00:00Z"), plan[1].notifyAt)
    }

    /** An empty schedule never loops indefinitely looking for study days. */
    @Test
    fun `bounds the scan through an empty schedule`() {
        var resolved = 0
        val plan = DailyReminderPlan.build(utc("2026-12-24T09:00:00Z"), utcZone, {
            resolved++
            none
        })

        assertTrue(plan.isEmpty())
        assertEquals(160, resolved)
    }

    private fun dateNumber(date: String) =
        HebrewCalendar.unixDaysToHebrew(LocalDate.parse(date).toEpochDay()).toDateNumber()

    private fun dateAt(utcMillis: Long, offset: LearningDateResolver.TimezoneOffsetSource) =
        LearningDateResolver.learningHebrewDate(utcMillis, offset).toDateNumber()

    private fun utc(iso: String) = Instant.parse(iso).toEpochMilli()

    private fun study(perekId: Int) = LearningDay(LearningDayStatus.STUDY, perekId, cycle = 1, projected = false)

    private companion object {
        val utcZone: TimeZone = TimeZone.getTimeZone("UTC")
        val none = LearningDay(LearningDayStatus.NONE, null, cycle = null, projected = false)
    }
}
