package com.tanah.daily929.dev.shell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Host coverage for the shell's pure window-size, navigation, and fold-posture policy. */
class ShellAdaptiveTest {

    /** Material width breakpoints resolve compact, medium, and expanded classes exactly. */
    @Test
    fun `width classes follow Material breakpoints`() {
        assertEquals(ShellWindowWidthClass.COMPACT, ShellAdaptive.widthClass(599f))
        assertEquals(ShellWindowWidthClass.MEDIUM, ShellAdaptive.widthClass(600f))
        assertEquals(ShellWindowWidthClass.MEDIUM, ShellAdaptive.widthClass(839f))
        assertEquals(ShellWindowWidthClass.EXPANDED, ShellAdaptive.widthClass(840f))
    }

    /** Medium and expanded windows show the rail only when vertical chrome fits. */
    @Test
    fun `navigation rail requires medium width and usable height`() {
        assertFalse(ShellAdaptive.navigationRailVisible(adaptiveTestWindow(width = 599f, heightDp = 700f)))
        assertFalse(ShellAdaptive.navigationRailVisible(adaptiveTestWindow(width = 700f, heightDp = 479f)))
        assertTrue(ShellAdaptive.navigationRailVisible(adaptiveTestWindow(width = 700f, heightDp = 480f)))
        assertTrue(ShellAdaptive.navigationRailVisible(adaptiveTestWindow(width = 900f, heightDp = 700f)))
    }

    /** A separating fold owns edge geometry, so the rail yields to the hinge-aware panes. */
    @Test
    fun `navigation rail hides while hinge separates the window`() {
        val hinge = adaptiveTestHinge(
            leftDp = 330f,
            rightDp = 350f,
            orientation = ShellHingeOrientation.VERTICAL,
        )

        assertFalse(
            ShellAdaptive.navigationRailVisible(adaptiveTestWindow(width = 700f, heightDp = 700f, hinge = hinge)),
        )
    }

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
            occluding = true,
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
            occluding = false,
        )

        assertEquals(3, ShellAdaptive.homeGridColumns(adaptiveTestWindow(width = 700f, hinge = hinge)))
    }

    /** Wide unfolded and tablet windows use an equal RTL spread with a comfortable gutter. */
    @Test
    fun `wide reader windows use a two pane spread`() {
        val layout = ShellAdaptive.readerLayout(adaptiveTestWindow(width = 900f, heightDp = 700f))

        assertEquals(ReaderPaneArrangement.VERTICAL_SPREAD, layout.arrangement)
        assertEquals(1f, layout.primaryWeight, 0.0001f)
        assertEquals(1f, layout.secondaryWeight, 0.0001f)
        assertEquals(24f, layout.gapDp, 0.0001f)
    }

    /** Compact reader windows stay in one reading column. */
    @Test
    fun `compact reader windows stay single pane`() {
        val layout = ShellAdaptive.readerLayout(adaptiveTestWindow(width = 420f, heightDp = 800f))

        assertEquals(ReaderPaneArrangement.SINGLE, layout.arrangement)
        assertEquals(0f, layout.gapDp, 0.0001f)
    }

    /** A vertical separating hinge sizes the scripture and companion panes outside the hinge. */
    @Test
    fun `book posture sizes panes around vertical hinge`() {
        val hinge = adaptiveTestHinge(
            leftDp = 360f,
            rightDp = 400f,
            orientation = ShellHingeOrientation.VERTICAL,
        )
        val layout = ShellAdaptive.readerLayout(adaptiveTestWindow(width = 800f, heightDp = 700f, hinge = hinge))

        assertEquals(ReaderPaneArrangement.VERTICAL_SPREAD, layout.arrangement)
        assertEquals(400f, layout.primaryWeight, 0.0001f)
        assertEquals(360f, layout.secondaryWeight, 0.0001f)
        assertEquals(40f, layout.gapDp, 0.0001f)
    }

    /** A horizontal separating hinge keeps scripture above and companion below the fold. */
    @Test
    fun `tabletop posture sizes panes around horizontal hinge`() {
        val hinge = adaptiveTestHinge(
            topDp = 320f,
            bottomDp = 360f,
            orientation = ShellHingeOrientation.HORIZONTAL,
        )
        val layout = ShellAdaptive.readerLayout(adaptiveTestWindow(width = 700f, heightDp = 700f, hinge = hinge))

        assertEquals(ReaderPaneArrangement.HORIZONTAL_SPLIT, layout.arrangement)
        assertEquals(320f, layout.primaryWeight, 0.0001f)
        assertEquals(340f, layout.secondaryWeight, 0.0001f)
        assertEquals(40f, layout.gapDp, 0.0001f)
    }

    /** A non-separating flat hinge never forces a cramped spread in a medium-width window. */
    @Test
    fun `flat hinge does not force spread`() {
        val hinge = adaptiveTestHinge(
            leftDp = 290f,
            rightDp = 310f,
            orientation = ShellHingeOrientation.VERTICAL,
            separating = false,
        )
        val layout = ShellAdaptive.readerLayout(adaptiveTestWindow(width = 600f, heightDp = 700f, hinge = hinge))

        assertEquals(ReaderPaneArrangement.SINGLE, layout.arrangement)
    }
}
