package com.tanah.daily929.dev.preferences

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** In-memory edge double for the preference contract tests. */
private class FakeStore : PreferenceKeyValueStore {
    val ints = mutableMapOf<String, Int>()
    val booleans = mutableMapOf<String, Boolean>()
    val strings = mutableMapOf<String, String>()
    val doubles = mutableMapOf<String, Double>()

    override fun getInt(key: String, defaultValue: Int): Int = ints[key] ?: defaultValue
    override fun getBoolean(key: String, defaultValue: Boolean): Boolean = booleans[key] ?: defaultValue
    override fun putInt(key: String, value: Int) {
        ints[key] = value
    }

    override fun putBoolean(key: String, value: Boolean) {
        booleans[key] = value
    }

    override fun getString(key: String, defaultValue: String): String = strings[key] ?: defaultValue
    override fun putString(key: String, value: String) {
        strings[key] = value
    }

    override fun getDouble(key: String, defaultValue: Double): Double = doubles[key] ?: defaultValue
    override fun putDouble(key: String, value: Double) {
        doubles[key] = value
    }

    override fun remove(key: String) {
        ints.remove(key)
        booleans.remove(key)
        strings.remove(key)
        doubles.remove(key)
    }
}

/** Preference normalization — corrupt state can never produce invalid values. */
class AppPreferencesTest {

    /** Defaults resolve without any stored state. */
    @Test
    fun `defaults resolve without any stored state`() {
        val prefs = AppPreferences(FakeStore())
        assertEquals(AppPreferences.PEREK_TO_LOAD_DEFAULT, prefs.perekToLoad)
        assertNull(prefs.lastLearntPerek)
        assertFalse(prefs.masoraMenuEnabled)
    }

    /** PerekToLoad normalizes invalid stored values to today's. */
    @Test
    fun `perekToLoad normalizes invalid stored values to today's`() {
        val store = FakeStore()
        store.ints[AppPreferences.KEY_PEREK_TO_LOAD] = 77
        assertEquals("corrupt values normalize at the boundary", 0, AppPreferences(store).perekToLoad)
    }

    /** LastLearnt accepts valid perakim and rejects out-of-range ones. */
    @Test
    fun `lastLearnt accepts valid perakim and rejects out-of-range ones`() {
        val store = FakeStore()
        store.ints[AppPreferences.KEY_LAST_LEARNT_PEREK] = 929
        assertEquals(929, AppPreferences(store).lastLearntPerek)
        store.ints[AppPreferences.KEY_LAST_LEARNT_PEREK] = 930
        assertNull("out-of-range stored state reads as absent", AppPreferences(store).lastLearntPerek)
    }

    /** Writing lastLearnt null removes the key entirely. */
    @Test
    fun `writing lastLearnt null removes the key entirely`() {
        val store = FakeStore()
        val prefs = AppPreferences(store)
        prefs.lastLearntPerek = 42
        assertTrue(store.ints.containsKey(AppPreferences.KEY_LAST_LEARNT_PEREK))
        prefs.lastLearntPerek = null
        assertFalse(
            "the absent state is removal, not a sentinel write",
            store.ints.containsKey(AppPreferences.KEY_LAST_LEARNT_PEREK),
        )
    }

    /** Every write raises the single preferences-changed event. */
    @Test
    fun `every write raises the single preferences-changed event`() {
        val prefs = AppPreferences(FakeStore())
        var events = 0
        prefs.addChangeListener { events++ }
        prefs.masoraMenuEnabled = true
        prefs.perekToLoad = 1
        assertEquals(2, events)
    }

    /** The migration-critical key strings are the normative inventory. */
    @Test
    fun `the migration-critical key strings are the normative inventory`() {
        assertEquals("perekToLoad", AppPreferences.KEY_PEREK_TO_LOAD)
        assertEquals("lastLearntPerek", AppPreferences.KEY_LAST_LEARNT_PEREK)
        assertEquals("masoraMenuEnabled", AppPreferences.KEY_MASORA_MENU_ENABLED)
        assertEquals("inAppBackButton", AppPreferences.KEY_IN_APP_BACK_BUTTON)
        assertEquals("lessonsVolume", AppPreferences.KEY_LESSONS_VOLUME)
    }

    /** Lessons volume persists as an independent normalized channel. */
    @Test
    fun `lessons volume defaults to full volume and normalizes at the boundary`() {
        val store = FakeStore()
        val prefs = AppPreferences(store)
        assertEquals(1.0, prefs.lessonsVolume, 0.0)
        prefs.lessonsVolume = 0.35
        assertEquals(0.35, store.doubles.getValue(AppPreferences.KEY_LESSONS_VOLUME), 0.0)
        store.doubles[AppPreferences.KEY_LESSONS_VOLUME] = 2.0
        assertEquals(1.0, AppPreferences(store).lessonsVolume, 0.0)
        store.doubles[AppPreferences.KEY_LESSONS_VOLUME] = Double.NaN
        assertEquals(1.0, AppPreferences(store).lessonsVolume, 0.0)
    }
}
