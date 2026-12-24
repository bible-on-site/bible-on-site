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
        assertFalse(ShellAdaptive.navigationRailVisible(window(width = 599f, heightDp = 700f)))
        assertFalse(ShellAdaptive.navigationRailVisible(window(width = 700f, heightDp = 479f)))
        assertTrue(ShellAdaptive.navigationRailVisible(window(width = 700f, heightDp = 480f)))
        assertTrue(ShellAdaptive.navigationRailVisible(window(width = 900f, heightDp = 700f)))
    }


    /** A separating fold owns edge geometry, so the rail yields to the hinge-aware panes. */
    @Test
    fun `navigation rail hides while hinge separates the window`() {
        val hinge = hinge(
            leftDp = 330f,
            rightDp = 350f,
            orientation = ShellHingeOrientation.VERTICAL,
        )

        assertFalse(ShellAdaptive.navigationRailVisible(window(width = 700f, heightDp = 700f, hinge = hinge)))
    }

    /** Home keeps the compact contract and uses wider grids only on larger classes. */
    @Test
    fun `home grid follows adaptive width classes`() {
        assertEquals(2, ShellAdaptive.homeGridColumns(window(width = 599f)))
        assertEquals(3, ShellAdaptive.homeGridColumns(window(width = 700f)))
        assertEquals(4, ShellAdaptive.homeGridColumns(window(width = 900f)))
    }

    /** Wide unfolded and tablet windows use an equal RTL spread with a comfortable gutter. */
    @Test
    fun `wide reader windows use a two pane spread`() {
        val layout = ShellAdaptive.readerLayout(window(width = 900f, heightDp = 700f))

        assertEquals(ReaderPaneArrangement.VERTICAL_SPREAD, layout.arrangement)
        assertEquals(1f, layout.primaryWeight, 0.0001f)
        assertEquals(1f, layout.secondaryWeight, 0.0001f)
        assertEquals(24f, layout.gapDp, 0.0001f)
    }

    /** Compact reader windows stay in one reading column. */
    @Test
    fun `compact reader windows stay single pane`() {
        val layout = ShellAdaptive.readerLayout(window(width = 420f, heightDp = 800f))

        assertEquals(ReaderPaneArrangement.SINGLE, layout.arrangement)
        assertEquals(0f, layout.gapDp, 0.0001f)
    }

    /** A vertical separating hinge sizes the scripture and companion panes outside the hinge. */
    @Test
    fun `book posture sizes panes around vertical hinge`() {
        val hinge = hinge(
            leftDp = 360f,
            rightDp = 400f,
            orientation = ShellHingeOrientation.VERTICAL,
        )
        val layout = ShellAdaptive.readerLayout(window(width = 800f, heightDp = 700f, hinge = hinge))

        assertEquals(ReaderPaneArrangement.VERTICAL_SPREAD, layout.arrangement)
        assertEquals(400f, layout.primaryWeight, 0.0001f)
        assertEquals(360f, layout.secondaryWeight, 0.0001f)
        assertEquals(40f, layout.gapDp, 0.0001f)
    }

    /** A horizontal separating hinge keeps scripture above and companion below the fold. */
    @Test
    fun `tabletop posture sizes panes around horizontal hinge`() {
        val hinge = hinge(
            topDp = 320f,
            bottomDp = 360f,
            orientation = ShellHingeOrientation.HORIZONTAL,
        )
        val layout = ShellAdaptive.readerLayout(window(width = 700f, heightDp = 700f, hinge = hinge))

        assertEquals(ReaderPaneArrangement.HORIZONTAL_SPLIT, layout.arrangement)
        assertEquals(320f, layout.primaryWeight, 0.0001f)
        assertEquals(340f, layout.secondaryWeight, 0.0001f)
        assertEquals(40f, layout.gapDp, 0.0001f)
    }

    /** A non-separating flat hinge never forces a cramped spread in a medium-width window. */
    @Test
    fun `flat hinge does not force spread`() {
        val hinge = hinge(
            leftDp = 290f,
            rightDp = 310f,
            orientation = ShellHingeOrientation.VERTICAL,
            separating = false,
        )
        val layout = ShellAdaptive.readerLayout(window(width = 600f, heightDp = 700f, hinge = hinge))

        assertEquals(ReaderPaneArrangement.SINGLE, layout.arrangement)
    }

    private fun window(
        width: Float,
        heightDp: Float = 800f,
        hinge: ShellHingeMetrics? = null,
    ): ShellWindowMetrics = ShellWindowMetrics(
        widthDp = width,
        heightDp = heightDp,
        widthClass = ShellAdaptive.widthClass(width),
        hinge = hinge,
    )

    private fun hinge(
        leftDp: Float = 0f,
        topDp: Float = 0f,
        rightDp: Float = 0f,
        bottomDp: Float = 0f,
        orientation: ShellHingeOrientation,
        separating: Boolean = true,
    ): ShellHingeMetrics = ShellHingeMetrics(
        leftDp = leftDp,
        topDp = topDp,
        rightDp = rightDp,
        bottomDp = bottomDp,
        orientation = orientation,
        separating = separating,
        occluding = true,
    )
}
