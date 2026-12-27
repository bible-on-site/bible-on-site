package com.tanah.daily929.dev.shell

import com.tanah.daily929.dev.shell.ReaderAdaptivePlanner.singlePaneHingeInsets
import com.tanah.daily929.dev.shell.ReaderAdaptivePlanner.windowInsideHinge
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Test

/** Exercises the clear-pane policy independently of the reader's two-pane layout. */
class ShellAdaptiveOrdinaryPaneTest {
    /** A crease with no separation or occlusion does not alter the usable window. */
    @Test
    fun `clear windows keep their original metrics`() {
        val crease = adaptiveTestHinge(leftDp = 500f, rightDp = 500f, orientation = ShellHingeOrientation.VERTICAL)
            .copy(separating = false, occluding = false)
        for (hinge in listOf(null, crease)) {
            val window = adaptiveTestWindow(width = 1000f, hinge = hinge)

            assertEquals(ReaderPaneInsets(), singlePaneHingeInsets(window))
            assertSame(window, windowInsideHinge(window))
        }
    }

    /** An equal vertical split uses the physical right pane, even for a zero-width fold. */
    @Test
    fun `vertical separating crease prefers right pane on a tie`() {
        val hinge = adaptiveTestHinge(leftDp = 390f, rightDp = 390f, orientation = ShellHingeOrientation.VERTICAL)
            .copy(occluding = false)
        val window = adaptiveTestWindow(width = 780f, hinge = hinge).copy(fontScale = 1.25f)

        assertEquals(ReaderPaneInsets(leftDp = 390f), singlePaneHingeInsets(window))
        assertEquals(
            adaptiveTestWindow(width = 390f).copy(fontScale = 1.25f),
            windowInsideHinge(window),
        )
    }

    /** Occlusion alone confines both navigation and content to the larger physical pane. */
    @Test
    fun `off center vertical occlusion keeps the wider left pane`() {
        val hinge = adaptiveTestHinge(leftDp = 880f, rightDp = 920f, orientation = ShellHingeOrientation.VERTICAL)
            .copy(separating = false)
        val window = adaptiveTestWindow(width = 1200f, hinge = hinge)

        assertFalse(ShellAdaptive.navigationRailVisible(window))
        assertEquals(ReaderPaneInsets(rightDp = 320f), singlePaneHingeInsets(window))
        assertEquals(adaptiveTestWindow(width = 880f), windowInsideHinge(window))
        assertEquals(4, ShellAdaptive.homeGridColumns(windowInsideHinge(window)))
    }

    /** An equal tabletop split uses the upper unobstructed area. */
    @Test
    fun `horizontal separating hinge prefers upper pane on a tie`() {
        val hinge = adaptiveTestHinge(topDp = 380f, bottomDp = 420f, orientation = ShellHingeOrientation.HORIZONTAL)
        val window = adaptiveTestWindow(width = 1000f, hinge = hinge)

        assertEquals(ReaderPaneInsets(bottomDp = 420f), singlePaneHingeInsets(window))
        assertEquals(adaptiveTestWindow(width = 1000f, heightDp = 380f), windowInsideHinge(window))
    }

    /** The pane choice uses usable geometry rather than the dimensions behind system bars. */
    @Test
    fun `asymmetric safe insets can move a tabletop dialog into the lower pane`() {
        val hinge = adaptiveTestHinge(topDp = 390f, bottomDp = 410f, orientation = ShellHingeOrientation.HORIZONTAL)
            .copy(separating = false)
        val window = adaptiveTestWindow(width = 850f, hinge = hinge)
        val safeWindow = ShellAdaptive.windowInsideInsets(window, 25f, 45f, 25f, 15f)

        assertEquals(ReaderPaneInsets(topDp = 365f), singlePaneHingeInsets(safeWindow))
        assertEquals(adaptiveTestWindow(width = 800f, heightDp = 375f), windowInsideHinge(safeWindow))
    }

    /** A hinge outside the inset-adjusted window does not consume the visible pane. */
    @Test
    fun `hinge behind a safe inset leaves the usable pane intact`() {
        val hinge = adaptiveTestHinge(leftDp = 0f, rightDp = 10f, orientation = ShellHingeOrientation.VERTICAL)
        val safeWindow = ShellAdaptive.windowInsideInsets(
            adaptiveTestWindow(width = 700f, hinge = hinge),
            20f, 0f, 0f, 0f,
        )

        assertEquals(ReaderPaneInsets(), singlePaneHingeInsets(safeWindow))
        assertEquals(adaptiveTestWindow(width = 680f), windowInsideHinge(safeWindow))
    }
}
