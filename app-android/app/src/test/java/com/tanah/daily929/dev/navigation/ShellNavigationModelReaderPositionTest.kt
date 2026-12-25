package com.tanah.daily929.dev.navigation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Reader-position synchronization contract of the shell navigation stack. */
class ShellNavigationModelReaderPositionTest {

    /** Reader movement updates the visible entry in place and consumes launch anchors. */
    @Test
    fun `reader position updates in place and clears launch anchors`() {
        val model = ShellNavigationModel()
        model.push(
            ShellRoute.PerekReader(
                ShellRoute.PerekReader.Kind.CALENDAR,
                perekId = 3,
                pasukNumber = 4,
                articleId = 7,
            ),
        )

        assertTrue(model.updateCurrentReaderPosition(4))
        val updated = model.currentRoute() as ShellRoute.PerekReader
        assertEquals(4, updated.perekId)
        assertNull(updated.pasukNumber)
        assertNull(updated.articleId)
        assertEquals(2, model.stackSnapshot().size)
    }

    /** Reader movement outside a reader surface leaves the navigation stack untouched. */
    @Test
    fun `reader position update is a no-op outside the reader`() {
        val model = ShellNavigationModel()

        assertFalse(model.updateCurrentReaderPosition(4))
        assertEquals(ShellRoute.Home, model.currentRoute())
    }
}
