package com.tanah.daily929.dev.reader.ui

import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val POSITION = 70
private const val WIDTH = 1_000
private const val DRAG = 250f

/** The physical slot projection behind the RTL perek swipe preview. */
class PerekCarouselGeometryTest {
    /** Lost capture never commits a gesture, even when its release would have turned. */
    @Test
    fun `cancelled releases always settle to the current page`() {
        for (delta in listOf(-1, 0, 1)) {
            assertEquals(POSITION, PerekCarouselGeometry.settleTarget(POSITION, delta, cancelled = true))
            assertEquals(POSITION + delta, PerekCarouselGeometry.settleTarget(POSITION, delta, cancelled = false))
        }
    }

    /** A zero-duration settle bypasses the scroller. */
    @Test
    fun `reduced motion uses instant settling`() {
        assertEquals(0, PerekCarouselGeometry.settleDurationMillis(reducedMotion = true))
        assertEquals(220, PerekCarouselGeometry.settleDurationMillis(reducedMotion = false))
    }

    /** Physical keys follow Hebrew reading order and stay within the corpus. */
    @Test
    fun `RTL keys advance left or down and clamp at corpus edges`() {
        val deltas = listOf(
            KeyEvent.KEYCODE_DPAD_LEFT to 1,
            KeyEvent.KEYCODE_PAGE_DOWN to 1,
            KeyEvent.KEYCODE_DPAD_RIGHT to -1,
            KeyEvent.KEYCODE_PAGE_UP to -1,
            KeyEvent.KEYCODE_ENTER to 0,
        )
        for ((key, delta) in deltas) {
            val actual = PerekCarouselGeometry.keyboardDelta(key)
            assertEquals(delta, actual)
            assertEquals(POSITION + delta, PerekCarouselGeometry.turnTarget(POSITION, actual))
            assertEquals((1 + delta).coerceAtLeast(1), PerekCarouselGeometry.turnTarget(1, actual))
            assertEquals((929 + delta).coerceAtMost(929), PerekCarouselGeometry.turnTarget(929, actual))
        }
        assertEquals(0, PerekCarouselGeometry.turnTarget(0, 1))
    }

    /** Host dispatch must not commit again on key release, repeat or while swiping. */
    @Test
    fun `one key press can start only one page turn`() {
        assertTrue(PerekCarouselGeometry.startsKeyboardTurn(KeyEvent.ACTION_DOWN, 0, dragging = false))
        assertFalse(PerekCarouselGeometry.startsKeyboardTurn(KeyEvent.ACTION_UP, 0, dragging = false))
        assertFalse(PerekCarouselGeometry.startsKeyboardTurn(KeyEvent.ACTION_DOWN, 1, dragging = false))
        assertFalse(PerekCarouselGeometry.startsKeyboardTurn(KeyEvent.ACTION_DOWN, 0, dragging = true))
    }

    /** A leftward drag brings the next perek toward the viewport and pushes the previous away. */
    @Test
    fun `leftward drag previews the next perek`() {
        assertEquals(WIDTH, PerekCarouselGeometry.pageLeft(POSITION, POSITION + 1, WIDTH, 0f))
        assertEquals(
            WIDTH - DRAG.toInt(),
            PerekCarouselGeometry.pageLeft(POSITION, POSITION + 1, WIDTH, DRAG),
        )
        assertEquals(
            -WIDTH - DRAG.toInt(),
            PerekCarouselGeometry.pageLeft(POSITION, POSITION - 1, WIDTH, DRAG),
        )
    }

    /** A rightward drag brings the previous perek toward the viewport and pushes the next away. */
    @Test
    fun `rightward drag previews the previous perek`() {
        assertEquals(
            -WIDTH + DRAG.toInt(),
            PerekCarouselGeometry.pageLeft(POSITION, POSITION - 1, WIDTH, -DRAG),
        )
        assertEquals(
            WIDTH + DRAG.toInt(),
            PerekCarouselGeometry.pageLeft(POSITION, POSITION + 1, WIDTH, -DRAG),
        )
    }
}
