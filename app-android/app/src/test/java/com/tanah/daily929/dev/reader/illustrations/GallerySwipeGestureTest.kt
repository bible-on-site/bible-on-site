package com.tanah.daily929.dev.reader.illustrations

import com.tanah.daily929.dev.reader.illustrations.GallerySwipeGesture.Axis
import org.junit.Assert.assertEquals
import org.junit.Test

/** Axis lock and Hebrew-flow step direction of the gallery drag. */
class GallerySwipeGestureTest {
    private val gesture = GallerySwipeGesture(directionSlop = 8f, stepThreshold = 12f)

    /** Finger direction maps to the reading-order step. */
    @Test
    fun `right to left advances and left to right returns`() {
        assertEquals(1, drag(toX = 60f, toY = 105f))
        assertEquals(-1, drag(toX = 140f, toY = 95f))
    }

    /** The first decided axis holds for the whole gesture. */
    @Test
    fun `vertical drag stays with scrolling even when it later turns sideways`() {
        gesture.begin(100f, 100f)
        assertEquals(Axis.VERTICAL, gesture.move(103f, 130f))
        assertEquals(Axis.VERTICAL, gesture.move(20f, 130f))
        assertEquals(0, gesture.end(20f))
    }

    /** Jitter is not a swipe. */
    @Test
    fun `movement within the slop is undecided and does not step`() {
        gesture.begin(100f, 100f)
        assertEquals(Axis.UNDECIDED, gesture.move(93f, 100f))
        assertEquals(0, gesture.end(80f))
    }

    /** Short drags snap back. */
    @Test
    fun `a horizontal drag shorter than the threshold does not step`() {
        assertEquals(0, drag(toX = 90f, toY = 100f))
    }

    private fun drag(toX: Float, toY: Float): Int {
        gesture.begin(100f, 100f)
        gesture.move(toX, toY)
        return gesture.end(toX)
    }
}
