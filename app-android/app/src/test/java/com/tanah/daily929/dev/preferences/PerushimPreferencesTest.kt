package com.tanah.daily929.dev.preferences

import org.junit.Assert.assertEquals
import org.junit.Test

/** Host pins of the perushim-specific durable preference surface. */
class PerushimPreferencesTest {

    @Test
    /** Perush scaling composes independently from pasuk scaling exactly like the reference. */
    fun `perush font factor composes factor and percent`() {
        val prefs = preferences()
        prefs.fontFactor = 1.5
        prefs.perushFontPercent = 120.0
        assertEquals(1.8, prefs.perushFontFactor, 0.0001)
    }

    @Test
    /** Inline commentary cap defaults to five and normalizes writes into the documented range. */
    fun `inline commentary limit defaults and clamps`() {
        val prefs = preferences()
        assertEquals(5, prefs.inlineCommentaryLimit)
        prefs.inlineCommentaryLimit = 0
        assertEquals(1, prefs.inlineCommentaryLimit)
        prefs.inlineCommentaryLimit = 101
        assertEquals(100, prefs.inlineCommentaryLimit)
    }

    private fun preferences(): AppPreferences = AppPreferences(InMemoryPreferenceStore())
}
