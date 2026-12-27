package com.tanah.daily929.dev.reader.ui

import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Shortcut and wheel ownership rules for the native reader. */
class ReaderInputTest {
    /** Page keys scroll rather than turning a perek. */
    @Test
    fun `horizontal keys turn while vertical and page keys scroll`() {
        listOf(KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT).forEach {
            assertEquals(ReaderKeyCommand.TURN, readerKeyCommand(it))
        }
        listOf(
            KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN, KeyEvent.KEYCODE_PAGE_UP, KeyEvent.KEYCODE_PAGE_DOWN,
        ).forEach {
            assertEquals(ReaderKeyCommand.SCROLL, readerKeyCommand(it))
        }
    }

    /** Playback bindings leave Tab and Enter available for native controls. */
    @Test
    fun `playback shortcuts leave standard focus and activation keys unclaimed`() {
        assertEquals(ReaderKeyCommand.PLAYBACK, readerKeyCommand(KeyEvent.KEYCODE_SPACE))
        assertEquals(ReaderKeyCommand.PLAYBACK, readerKeyCommand(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE))
        assertNull(readerKeyCommand(KeyEvent.KEYCODE_TAB))
        assertNull(readerKeyCommand(KeyEvent.KEYCODE_ENTER))
    }

    /** Only an initial unmodified Space can override scripture's native page-down. */
    @Test
    fun `space gets playback priority only when scripture has focus`() {
        assertTrue(readerKeyPreemptsFocusDispatch(KeyEvent.KEYCODE_SPACE, true, true))
        assertFalse(readerKeyPreemptsFocusDispatch(KeyEvent.KEYCODE_SPACE, false, true))
        assertFalse(readerKeyPreemptsFocusDispatch(KeyEvent.KEYCODE_SPACE, true, false))
        assertFalse(readerKeyPreemptsFocusDispatch(KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE, true, true))
    }

    /** Keeps horizontal focus traversal native outside scripture and for modified or repeated events. */
    @Test
    fun `horizontal turns get priority only for initial unmodified scripture keys`() {
        for (key in listOf(KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_DPAD_RIGHT)) {
            assertTrue(readerKeyPreemptsFocusDispatch(key, true, true))
            assertFalse(readerKeyPreemptsFocusDispatch(key, false, true))
            assertFalse(readerKeyPreemptsFocusDispatch(key, true, false))
        }
        assertFalse(readerKeyPreemptsFocusDispatch(KeyEvent.KEYCODE_DPAD_DOWN, true, true))
        assertFalse(readerKeyPreemptsFocusDispatch(KeyEvent.KEYCODE_TAB, true, true))
    }

    /** An event cannot skip perakim even if it reports more than one detent. */
    @Test
    fun `a vertical wheel event steps once in the direction of scroll`() {
        assertEquals(1, wheelStep(vertical = 1f, horizontal = 0f, modified = false))
        assertEquals(-1, wheelStep(vertical = -1f, horizontal = 0f, modified = false))
        assertEquals(1, wheelStep(vertical = 4f, horizontal = 0f, modified = false))
    }

    /** Only a complete, unmodified vertical detent is eligible. */
    @Test
    fun `empty partial mixed-axis or modified wheel events do not navigate`() {
        listOf(0f, 0.5f, -0.5f, Float.NaN, Float.POSITIVE_INFINITY).forEach {
            assertEquals(0, wheelStep(vertical = it, horizontal = 0f, modified = false))
        }
        assertEquals(0, wheelStep(vertical = -1f, horizontal = 1f, modified = false))
        assertEquals(0, wheelStep(vertical = 1f, horizontal = 0f, modified = true))
    }
}
