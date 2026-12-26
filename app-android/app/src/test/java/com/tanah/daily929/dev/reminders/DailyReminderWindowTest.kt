package com.tanah.daily929.dev.reminders

import com.tanah.daily929.dev.calendar.HebrewCalendar
import com.tanah.daily929.dev.catalog.PerekScheduleLoader
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import com.tanah.daily929.dev.shell.CatalogLanePayload
import java.time.Instant
import java.time.LocalDate
import java.util.TimeZone
import org.junit.Assert.assertEquals
import org.junit.Test

class DailyReminderWindowTest {
    @Test
    fun `delivery adds a reminder beyond the initial window without reopening the app`() {
        val fixture = Fixture()
        fixture.refresh()
        assertEquals((1..48).toList(), fixture.alarms.pending.keys.toList())

        fixture.fire(perekId = 1)

        assertEquals(listOf(1), fixture.alarms.posted)
        assertEquals((2..49).toList(), fixture.alarms.pending.keys.toList())
    }

    @Test
    fun `refresh after reboot restores a due alarm without reposting a delivered reminder`() {
        val fixture = Fixture()
        fixture.refresh()
        val due = checkNotNull(fixture.alarms.pending[1])
        fixture.now = due.notifyAt + 60_000
        fixture.alarms.pending.clear()

        fixture.refresh()

        assertEquals(due, fixture.alarms.pending[1])
        assertEquals((1..48).toList(), fixture.alarms.pending.keys.toList())
        fixture.fire(perekId = 1)
        fixture.alarms.pending.clear()
        fixture.refresh()
        assertEquals(listOf(1), fixture.alarms.posted)
        assertEquals((2..49).toList(), fixture.alarms.pending.keys.toList())
    }

    private class Fixture {
        private val store = InMemoryPreferenceStore()
        val preferences = DailyReminderPreferences(store) { false }.apply { enabled = true }
        val alarms = FakeAlarms()
        val zone: TimeZone = TimeZone.getTimeZone("UTC")
        var now = Instant.parse("2026-12-24T09:00:00Z").toEpochMilli()
        val window = DailyReminderWindow(store, preferences, alarms) { now }
        val load = {
            val firstDay = LocalDate.parse("2026-12-24").toEpochDay()
            val schedule = PerekScheduleLoader.build((1..50).map { id ->
                val hebrewDate = HebrewCalendar.unixDaysToHebrew(firstDay + id - 1).toDateNumber()
                Triple(id, 1, hebrewDate.toString())
            })
            CatalogLanePayload(null, schedule)
        }

        fun refresh() = window.refresh(load, zone)

        fun fire(perekId: Int) {
            val reminder = checkNotNull(alarms.pending.remove(perekId))
            now = maxOf(reminder.notifyAt, now)
            val delivery = DailyReminderWindow.Delivery(perekId, reminder.notifyAt, perekId.toString())
            window.deliver(delivery, load, zone)
        }
    }

    private class FakeAlarms : DailyReminderWindow.Alarms {
        val pending = mutableMapOf<Int, DailyReminder>()
        val posted = mutableListOf<Int>()

        override fun canNotify() = true

        override fun arm(reminder: DailyReminder, source: String) {
            pending[reminder.perekId] = reminder
        }

        override fun disarm(reminder: DailyReminder) {
            pending.remove(reminder.perekId)
        }

        override fun post(reminder: DailyReminder, source: String, now: Long) {
            posted.add(reminder.perekId)
        }

        override fun clearNotifications() = posted.clear()
    }
}
