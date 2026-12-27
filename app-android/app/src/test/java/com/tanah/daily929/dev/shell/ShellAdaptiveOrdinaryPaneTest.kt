package com.tanah.daily929.dev.shell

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

            assertEquals(ReaderPaneInsets(), ShellAdaptive.singlePaneHingeInsets(window))
            assertSame(window, ShellAdaptive.windowInsideHinge(window))
        }
    }

    /** An equal vertical split uses the physical right pane, even for a zero-width fold. */
    @Test
    fun `vertical separating crease prefers right pane on a tie`() {
        val hinge = adaptiveTestHinge(leftDp = 390f, rightDp = 390f, orientation = ShellHingeOrientation.VERTICAL)
            .copy(occluding = false)
        val window = adaptiveTestWindow(width = 780f, hinge = hinge).copy(fontScale = 1.25f)

        assertEquals(ReaderPaneInsets(leftDp = 390f), ShellAdaptive.singlePaneHingeInsets(window))
        assertEquals(
            adaptiveTestWindow(width = 390f).copy(fontScale = 1.25f),
            ShellAdaptive.windowInsideHinge(window),
        )
    }

    /** Occlusion alone confines both navigation and content to the larger physical pane. */
    @Test
    fun `off center vertical occlusion keeps the wider left pane`() {
        val hinge = adaptiveTestHinge(leftDp = 880f, rightDp = 920f, orientation = ShellHingeOrientation.VERTICAL)
            .copy(separating = false)
        val window = adaptiveTestWindow(width = 1200f, hinge = hinge)

        assertFalse(ShellAdaptive.navigationRailVisible(window))
        assertEquals(ReaderPaneInsets(rightDp = 320f), ShellAdaptive.singlePaneHingeInsets(window))
        assertEquals(adaptiveTestWindow(width = 880f), ShellAdaptive.windowInsideHinge(window))
        assertEquals(4, ShellAdaptive.homeGridColumns(ShellAdaptive.windowInsideHinge(window)))
    }

    /** An equal tabletop split uses the upper unobstructed area. */
    @Test
    fun `horizontal separating hinge prefers upper pane on a tie`() {
        val hinge = adaptiveTestHinge(topDp = 380f, bottomDp = 420f, orientation = ShellHingeOrientation.HORIZONTAL)
        val window = adaptiveTestWindow(width = 1000f, hinge = hinge)

        assertEquals(ReaderPaneInsets(bottomDp = 420f), ShellAdaptive.singlePaneHingeInsets(window))
        assertEquals(adaptiveTestWindow(width = 1000f, heightDp = 380f), ShellAdaptive.windowInsideHinge(window))
    }

    /** The pane choice uses usable geometry rather than the dimensions behind system bars. */
    @Test
    fun `asymmetric safe insets can move a tabletop dialog into the lower pane`() {
        val hinge = adaptiveTestHinge(topDp = 390f, bottomDp = 410f, orientation = ShellHingeOrientation.HORIZONTAL)
            .copy(separating = false)
        val window = adaptiveTestWindow(width = 850f, hinge = hinge)
        val safeWindow = ShellAdaptive.windowInsideInsets(window, 25f, 45f, 25f, 15f)

        assertEquals(ReaderPaneInsets(topDp = 365f), ShellAdaptive.singlePaneHingeInsets(safeWindow))
        assertEquals(adaptiveTestWindow(width = 800f, heightDp = 375f), ShellAdaptive.windowInsideHinge(safeWindow))
    }

    /** A hinge outside the inset-adjusted window does not consume the visible pane. */
    @Test
    fun `hinge behind a safe inset leaves the usable pane intact`() {
        val hinge = adaptiveTestHinge(leftDp = 0f, rightDp = 10f, orientation = ShellHingeOrientation.VERTICAL)
        val safeWindow = ShellAdaptive.windowInsideInsets(
            adaptiveTestWindow(width = 700f, hinge = hinge),
            20f, 0f, 0f, 0f,
        )

        assertEquals(ReaderPaneInsets(), ShellAdaptive.singlePaneHingeInsets(safeWindow))
        assertEquals(adaptiveTestWindow(width = 680f), ShellAdaptive.windowInsideHinge(safeWindow))
    }
}
