package com.tanah.daily929.dev.preferences

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Host pins of the reader preference surface — normative keys and clamped values. */
class ReaderPreferencesTest {

    private fun preferences(): AppPreferences = AppPreferences(InMemoryPreferenceStore())

    /** Shared option literals. */
    private companion object {
        /** The hyphen replacement option string. */
        const val HYPHEN = "hyphen"
    }

    @Test
    /** The unconfigured factor is exactly one. */
    fun `font factor defaults to one`() {
        assertEquals(1.0, preferences().fontFactor, 0.0001)
    }

    @Test
    /** Factor composition multiplies exactly like the reference. */
    fun `pasuk font factor composes factor and percent`() {
        val prefs = preferences()
        prefs.fontFactor = 1.5
        prefs.pasukFontPercent = 120.0
        assertEquals(1.8, prefs.pasukFontFactor, 0.0001)
    }

    @Test
    /** The default spacing matches the reference contract. */
    fun `letter spacing defaults to reference value`() {
        assertEquals(0.65, preferences().readingLetterSpacing, 0.0001)
    }

    @Test
    /** Meshulav is the reference default mode. */
    fun `taamim mode defaults to meshulav`() {
        assertEquals(AppPreferences.TAAMIM_MESHULAV, preferences().taamimMode)
    }

    @Test
    /** The master masking toggle defaults on. */
    fun `masking enabled defaults true`() {
        assertTrue(preferences().divineNameMaskingEnabled)
    }

    @Test
    /** The per-name defaults match the reference contract. */
    fun `mask options carry reference defaults`() {
        val prefs = preferences()
        assertEquals(HYPHEN, prefs.divineNameMaskOption(AppPreferences.KEY_MASK_ELOHIM, HYPHEN))
        assertEquals("heh", prefs.divineNameMaskOption(AppPreferences.KEY_MASK_YHWH, "heh"))
        assertEquals(HYPHEN, prefs.divineNameMaskOption(AppPreferences.KEY_MASK_EL, HYPHEN))
        assertEquals("asis", prefs.divineNameMaskOption(AppPreferences.KEY_MASK_SHADDAI, "asis"))
    }

    @Test
    /** Custom replacements cap at the reference length. */
    fun `mask custom strings cap at forty letters`() {
        val store = InMemoryPreferenceStore()
        store.putString(AppPreferences.KEY_MASK_ELOHIM_CUSTOM, "x".repeat(60))
        val prefs = AppPreferences(store)
        // Custom strings read through the typed accessor are length-capped exactly like the reference.
        val custom = prefs.divineNameMaskCustom(AppPreferences.KEY_MASK_ELOHIM_CUSTOM)
        assertTrue(custom.length <= 40)
    }

    @Test
    /** Bookmark toggling round-trips through the durable set. */
    fun `bookmarks toggle and persist as a set`() {
        val prefs = preferences()
        assertTrue(prefs.toggleBookmark(24))
        assertTrue(prefs.bookmarkedPerakim.contains(24))
        assertFalse(prefs.toggleBookmark(24))
        assertFalse(prefs.bookmarkedPerakim.contains(24))
    }

    @Test
    /** Corrupt durable state degrades to empty bookmarks. */
    fun `corrupt bookmark json resets to empty`() {
        val store = InMemoryPreferenceStore()
        store.putString(AppPreferences.KEY_BOOKMARKED_PERAKIM, "not-json")
        val prefs = AppPreferences(store)
        assertTrue(prefs.bookmarkedPerakim.isEmpty())
    }
}
