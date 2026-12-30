package com.tanah.daily929.dev.navigation

import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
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

        assertTrue(model.updateCurrentReaderTarget(perekId = 4, pasukAnchor = null, articleId = null))
        val updated = model.currentRoute() as ShellRoute.PerekReader
        assertEquals(4, updated.perekId)
        assertNull(updated.pasukNumber)
        assertNull(updated.articleId)
        assertEquals(2, model.stackSnapshot().size)
    }

    /** In-content commentary links keep their full target durable on the visible reader entry. */
    @Test
    fun `reader link target updates in place and preserves anchors`() {
        val model = ShellNavigationModel()
        model.push(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = 3))

        assertTrue(model.updateCurrentReaderTarget(perekId = 11, pasukAnchor = PasukViewportAnchor(5), articleId = 8))
        val updated = model.currentRoute() as ShellRoute.PerekReader
        assertEquals(11, updated.perekId)
        assertEquals(5, updated.pasukNumber)
        assertEquals(8, updated.articleId)
        assertEquals(2, model.stackSnapshot().size)
    }

    /** User-driven scroll anchors update the visible reader in place for recreation. */
    @Test
    fun `reader pasuk anchor updates in place and consumes article targets`() {
        val model = ShellNavigationModel()
        model.push(
            ShellRoute.PerekReader(
                ShellRoute.PerekReader.Kind.CALENDAR,
                perekId = 11,
                pasukNumber = 2,
                articleId = 8,
            ),
        )

        assertTrue(
            model.updateCurrentReaderTarget(
                perekId = 11,
                pasukAnchor = PasukViewportAnchor(9, 512, 1),
                articleId = null,
            ),
        )
        val updated = model.currentRoute() as ShellRoute.PerekReader
        assertEquals(11, updated.perekId)
        assertEquals(9, updated.pasukNumber)
        assertEquals(512, updated.pasukAnchorFractionMilli)
        assertEquals(1, updated.pasukAnchorCopyIndex)
        assertNull(updated.articleId)
        assertEquals(2, model.stackSnapshot().size)
    }

    /** A live pasuk anchor materializes the actual perek on a preference-resolved route. */
    @Test
    fun `reader pasuk anchor materializes a preference-resolved perek`() {
        val model = ShellNavigationModel()
        model.push(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR))

        assertTrue(
            model.updateCurrentReaderTarget(
                perekId = 11,
                pasukAnchor = PasukViewportAnchor(9),
                articleId = null,
            ),
        )
        val updated = model.currentRoute() as ShellRoute.PerekReader
        assertEquals(11, updated.perekId)
        assertEquals(9, updated.pasukNumber)
    }

    /** Reader movement outside a reader surface leaves the navigation stack untouched. */
    @Test
    fun `reader position update is a no-op outside the reader`() {
        val model = ShellNavigationModel()

        assertFalse(model.updateCurrentReaderTarget(perekId = 4, pasukAnchor = null, articleId = null))
        assertEquals(ShellRoute.Home, model.currentRoute())
    }
}
