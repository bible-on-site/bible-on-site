package com.tanah.daily929.dev.recitation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Button glyph, enablement and unavailability hints. */
class RecitationControlStateTest {
    private val idle = RecitationControlInputs(
        offered = true,
        hasTrack = true,
        textMatches = true,
        ready = true,
        installed = true,
        chapterSelection = false,
        playing = false,
        barIssued = false,
        state = RecitationState.IDLE,
        downloading = false,
    )

    /** Only bar issued playback shows pause. */
    @Test
    fun onlyBarIssuedPlaybackShowsPause() {
        val playing = idle.copy(playing = true, state = RecitationState.PLAYING)

        assertTrue(playing.copy(barIssued = true).controlState().pause)
        assertFalse(playing.controlState().pause)
    }

    /** Play replaces headphones only while a request the bar cannot pause is loaded. */
    @Test
    fun playGlyphMarksALoadedRequest() {
        val playing = idle.copy(playing = true, state = RecitationState.PLAYING)

        assertFalse(idle.controlState().resume)
        assertTrue(playing.controlState().resume)
        assertFalse(playing.copy(barIssued = true).controlState().resume)
        assertTrue(playing.copy(barIssued = true, state = RecitationState.PAUSED).controlState().resume)
    }

    /** Every unavailable reason has a hint. */
    @Test
    fun everyUnavailableReasonHasAHint() {
        assertEquals("אין הקלטה לפרק זה", idle.copy(hasTrack = false).controlState().hint)
        assertEquals("הורדת הקלטות הספר והשמעה", idle.copy(installed = false).controlState().hint)
        assertEquals("ההקלטה אינה תואמת לטקסט המותקן", idle.copy(textMatches = false).controlState().hint)
        assertEquals("הקראת מילים ופסוקים אינה זמינה", idle.copy(ready = false).controlState().hint)
        assertEquals("מוריד את הקלטות הספר...", idle.copy(downloading = true).controlState().hint)
        assertTrue(idle.copy(downloading = true).controlState().busy)
    }

    /** The toolbar plays a recording still waiting for word timings. */
    @Test
    fun headerPlaysTheChapterWithoutAlignment() {
        val pending = idle.copy(ready = false)

        assertTrue(pending.headerState().enabled)
        assertFalse(pending.copy(textMatches = false).headerState().enabled)
        assertFalse(pending.copy(hasTrack = false).headerState().enabled)
    }

    /** Chapter selection plays without alignment. */
    @Test
    fun chapterSelectionPlaysWithoutAlignment() {
        assertTrue(idle.copy(ready = false, chapterSelection = true).controlState().enabled)
        assertFalse(idle.copy(ready = false).controlState().enabled)
    }
}
