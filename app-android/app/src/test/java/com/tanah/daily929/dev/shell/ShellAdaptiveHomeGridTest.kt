package com.tanah.daily929.dev.shell

import org.junit.Assert.assertEquals
import org.junit.Test

/** Host coverage for the home grid's width-class and hinge posture policy. */
class ShellAdaptiveHomeGridTest {

    /** Home keeps the compact contract and uses wider grids only on larger classes. */
    @Test
    fun `home grid follows adaptive width classes`() {
        assertEquals(2, ShellAdaptive.homeGridColumns(adaptiveTestWindow(width = 599f)))
        assertEquals(3, ShellAdaptive.homeGridColumns(adaptiveTestWindow(width = 700f)))
        assertEquals(4, ShellAdaptive.homeGridColumns(adaptiveTestWindow(width = 900f)))
    }

    /** An opaque center hinge keeps the home grid to two side columns instead of cutting a center tile. */
    @Test
    fun `home grid avoids center tiles across opaque vertical hinges`() {
        val hinge = adaptiveTestHinge(
            leftDp = 340f,
            rightDp = 360f,
            orientation = ShellHingeOrientation.VERTICAL,
        )

        assertEquals(2, ShellAdaptive.homeGridColumns(adaptiveTestWindow(width = 700f, hinge = hinge)))
    }

    /** A non-occluding hinge does not reduce the medium home grid. */
    @Test
    fun `home grid keeps three columns across a non occluding vertical hinge`() {
        val hinge = adaptiveTestHinge(
            leftDp = 340f,
            rightDp = 360f,
            orientation = ShellHingeOrientation.VERTICAL,
        ).copy(occluding = false)

        assertEquals(3, ShellAdaptive.homeGridColumns(adaptiveTestWindow(width = 700f, hinge = hinge)))
    }
}
