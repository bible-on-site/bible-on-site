package com.tanah.daily929.dev.reminders

import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Startup and upgrade intent gate for the local reminder lane. */
class DailyReminderPreferencesTest {
    /** New installations stay off until enabled and do not depend on Firebase. */
    @Test
    fun `fresh installs stay off and keep the choice across restarts`() {
        val store = InMemoryPreferenceStore()
        val settings = DailyReminderPreferences(store) { false }

        assertFalse(settings.enabled)
        assertTrue(settings.canSchedule)
        settings.enabled = true

        val restarted = DailyReminderPreferences(store) { true }
        assertTrue(restarted.enabled)
        assertTrue(restarted.canSchedule)
        restarted.enabled = false
        assertFalse(settings.enabled)
    }

    /** Only a confirmed retirement lets an upgrade start the local window. */
    @Test
    fun `preserves an upgrade opt in but blocks delivery until legacy retirement`() {
        val store = InMemoryPreferenceStore()
        store.putBoolean(DailyReminderPreferences.DAILY_PEREK_KEY, true)
        val settings = DailyReminderPreferences(store) { true }

        assertTrue(settings.enabled)
        assertFalse(settings.canSchedule)
        store.putString("push.legacy_daily_retired", "1")
        assertTrue(settings.canSchedule)
    }

    /** An unresolved legacy install can turn off, not start a second delivery lane. */
    @Test
    fun `retirement pending still allows opt out`() {
        val store = InMemoryPreferenceStore()
        store.putBoolean(DailyReminderPreferences.DAILY_PEREK_KEY, true)
        val settings = DailyReminderPreferences(store) { true }

        settings.enabled = false
        settings.enabled = true
        assertFalse(settings.enabled)
        assertFalse(settings.canSchedule)
    }
}
