package com.tanah.daily929.dev.reader.ui

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** When the recitation follow scroll moves the page. */
class FollowScrollTest {
    /** A row on screen stays where it is. */
    @Test
    fun aRowOnScreenIsNotScrolled() {
        assertFalse(rowNeedsFollow(rowTop = 100, rowBottom = 200, viewportTop = 100, viewportBottom = 800))
        assertFalse(rowNeedsFollow(rowTop = 700, rowBottom = 800, viewportTop = 100, viewportBottom = 800))
        assertFalse(rowNeedsFollow(rowTop = 100, rowBottom = 900, viewportTop = 100, viewportBottom = 800))
    }

    /** A row cut off or outside the viewport is brought into view. */
    @Test
    fun aHiddenOrCutRowIsScrolled() {
        assertTrue(rowNeedsFollow(rowTop = 50, rowBottom = 150, viewportTop = 100, viewportBottom = 800))
        assertTrue(rowNeedsFollow(rowTop = 750, rowBottom = 850, viewportTop = 100, viewportBottom = 800))
        assertTrue(rowNeedsFollow(rowTop = 900, rowBottom = 950, viewportTop = 100, viewportBottom = 800))
    }
}
