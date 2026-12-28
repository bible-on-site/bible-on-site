package com.tanah.daily929.dev.reader.ui

import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import org.junit.Assert.assertEquals
import org.junit.Test

/** Repaint requests are limited to writes that change the open reader's typography. */
class ReaderTypographyObserverTest {
    private val preferences = AppPreferences(InMemoryPreferenceStore())
    private var repaints = 0
    private val observer = ReaderTypographyObserver(preferences) { repaints++ }

    @Test
    /** Size and spacing writes repaint. */
    fun `each typography change requests one repaint`() {
        preferences.fontFactor = 1.25
        preferences.pasukFontPercent = 120.0
        preferences.perushFontPercent = 80.0
        preferences.readingLetterSpacing = 1.0

        assertEquals(4, repaints)
        assertEquals(4, observer.version)
    }

    @Test
    /** Writes that leave typography alone are ignored. */
    fun `unrelated and unchanged writes keep the open reader`() {
        preferences.lastLearntPerek = 12
        preferences.articleFontPercent = 150.0
        preferences.pasukFontPercent = preferences.pasukFontPercent

        assertEquals(0, repaints)
    }

    @Test
    /** A released reader is no longer notified. */
    fun `released observer stops repainting`() {
        observer.release()
        preferences.fontFactor = 1.5

        assertEquals(0, repaints)
    }
}
