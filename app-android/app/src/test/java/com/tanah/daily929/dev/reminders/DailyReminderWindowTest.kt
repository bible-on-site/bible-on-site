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

/** Exercises reminder reconciliation against persisted records and simulated platform alarms. */
class DailyReminderWindowTest {
    /** Firing a one-shot alarm maintains a full rolling window. */
    @Test
    fun `delivery adds a reminder beyond the initial window without reopening the app`() {
        val fixture = Fixture()
        fixture.refresh()
        assertEquals((1..48).toList(), fixture.alarms.pending.keys.toList())

        fixture.fire(perekId = 1)

        assertEquals(listOf(1), fixture.alarms.posted)
        assertEquals((2..49).toList(), fixture.alarms.pending.keys.toList())
        assertEquals(emptyList<DailyReminder.Expiry>(), fixture.alarms.expiryAlarms)
    }

    /** Reconciliation restores a lost alarm without duplicating a notification already shown. */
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

    /** The pre-O fallback cancels the matching occurrence only after its learning day ends. */
    @Test
    fun `alarms expire only the associated notification at tzeit when native timeout is unavailable`() {
        val fixture = Fixture(hasNotificationTimeout = false)
        fixture.refresh()
        val reminder = checkNotNull(fixture.alarms.pending[1])
        fixture.fire(perekId = 1)

        assertEquals(listOf(reminder.expiry), fixture.alarms.expiryAlarms)
        val later = reminder.expiry.copy(expiresAt = reminder.expiresAt + 1)
        fixture.alarms.visible.add(later)
        fixture.now = reminder.expiresAt - 1
        fixture.window.expire(reminder.expiry)
        assertEquals(setOf(reminder.expiry, later), fixture.alarms.visible)

        fixture.now = reminder.expiresAt
        fixture.window.expire(reminder.expiry)
        assertEquals(setOf(later), fixture.alarms.visible)
    }

    private class Fixture(hasNotificationTimeout: Boolean = true) {
        private val store = InMemoryPreferenceStore()
        val preferences = DailyReminderPreferences(store) { false }.apply { enabled = true }
        val alarms = FakeAlarms(hasNotificationTimeout)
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

    private class FakeAlarms(override val hasNotificationTimeout: Boolean) : DailyReminderWindow.Alarms {
        val pending = mutableMapOf<Int, DailyReminder>()
        val posted = mutableListOf<Int>()
        val expiryAlarms = mutableListOf<DailyReminder.Expiry>()
        val visible = mutableSetOf<DailyReminder.Expiry>()

        override fun canNotify() = true

        override fun arm(reminder: DailyReminder, source: String) {
            pending[reminder.perekId] = reminder
        }

        override fun disarm(reminder: DailyReminder) {
            pending.remove(reminder.perekId)
        }

        override fun post(reminder: DailyReminder, source: String, now: Long) {
            posted.add(reminder.perekId)
            visible.add(reminder.expiry)
        }

        override fun armExpiry(expiry: DailyReminder.Expiry) {
            expiryAlarms.add(expiry)
        }

        override fun cancelNotification(expiry: DailyReminder.Expiry) {
            visible.remove(expiry)
        }

        override fun clearNotifications() = visible.clear()
    }
}
