package com.tanah.daily929.dev.reminders

import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore

internal class DailyReminderPreferences(
    private val store: PreferenceKeyValueStore,
    private val hasLegacyPreference: () -> Boolean,
) {
    var enabled: Boolean
        get() = store.getBoolean(DAILY_PEREK_KEY, false)
        set(value) {
            if (canSchedule) {
                store.putString(LEGACY_RETIRED_KEY, RETIRED)
                store.putBoolean(DAILY_PEREK_KEY, value)
            } else if (!value) {
                store.putBoolean(DAILY_PEREK_KEY, false)
            }
        }

    // No Firebase Messaging lane is available in the native app yet. Keep legacy
    // intent, but never overlap an unretired MAUI subscription with local alarms.
    val canSchedule: Boolean
        get() = store.getString(LEGACY_RETIRED_KEY, "") == RETIRED || !hasLegacyPreference()

    companion object {
        const val DAILY_PEREK_KEY = "dailyPerekPushEnabled"
        private const val LEGACY_RETIRED_KEY = "push.legacy_daily_retired"
        private const val RETIRED = "1"
    }
}
