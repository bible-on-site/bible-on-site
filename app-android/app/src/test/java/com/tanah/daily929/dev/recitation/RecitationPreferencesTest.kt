package com.tanah.daily929.dev.recitation

import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.PasukDisplaySpans
import com.tanah.daily929.dev.reader.text.TaamimMode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** MAUI-compatible preference semantics and word tap targets. */
class RecitationPreferencesTest {
    /** Defaults and clamps match the shipped application. */
    @Test
    fun defaultsAndClampsMatchTheShippedApplication() {
        val preferences = AppPreferences(InMemoryPreferenceStore())

        assertTrue(preferences.qriynotEnabled && preferences.recitationAutoScroll)
        assertEquals(-1, preferences.recitationVersePauseMs)
        preferences.recitationSpeed = 9.0
        preferences.recitationVolume = Double.NaN
        preferences.recitationVersePauseMs = 9000
        assertEquals(2.0, preferences.recitationSpeed, 0.0)
        assertEquals(1.0, preferences.recitationVolume, 0.0)
        assertEquals(5000, preferences.recitationVersePauseMs)
    }

    /** Word targets follow the spoken segment not the written one. */
    @Test
    fun wordTargetsFollowTheSpokenSegmentNotTheWrittenOne() {
        val pasuk = Pasuk(
            1,
            1,
            "אב גד",
            listOf(
                PasukSegment(PasukSegment.Type.KTIV, "אב", 1),
                PasukSegment(PasukSegment.Type.QRI, "גד", -1),
            ),
        )
        val inputs = PasukDisplayInputs(DivineNameMaskingOptions.DISABLED, null, TaamimMode.MESHULAV)

        val pasukText = PasukDisplaySpans.build(pasuk, inputs).joinToString("") { it.text }
        val rendered = "א $pasukText"
        val ranges = PasukDisplaySpans.qriRanges(pasuk, inputs, rendered, from = 2)

        assertEquals(setOf(2), ranges.keys)
        assertEquals("גד", rendered.substring(ranges.getValue(2)))
    }
}
