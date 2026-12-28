package com.tanah.daily929.dev.shell

import org.junit.Assert.assertEquals
import org.junit.Test

/** Host coverage for safe-inset coordinate conversion before hinge-aware pane sizing. */
class ShellAdaptiveInsetsTest {

    /** Safe-drawing insets shift hinge bounds into the same coordinate space as the pane row. */
    @Test
    fun `insets shift vertical hinge geometry before pane sizing`() {
        val hinge = adaptiveTestHinge(
            leftDp = 360f,
            rightDp = 400f,
            orientation = ShellHingeOrientation.VERTICAL,
        )
        val contentWindow = ShellAdaptive.windowInsideInsets(
            window = adaptiveTestWindow(width = 800f, heightDp = 700f, hinge = hinge),
            leftDp = 10f,
            topDp = 20f,
            rightDp = 30f,
            bottomDp = 40f,
        )
        val layout = ReaderAdaptivePlanner.readerLayout(contentWindow)

        assertEquals(760f, contentWindow.widthDp, 0.0001f)
        assertEquals(350f, contentWindow.hinge?.leftDp ?: 0f, 0.0001f)
        assertEquals(390f, contentWindow.hinge?.rightDp ?: 0f, 0.0001f)
        assertEquals(370f, layout.primaryWeight, 0.0001f)
        assertEquals(350f, layout.secondaryWeight, 0.0001f)
        assertEquals(40f, layout.gapDp, 0.0001f)
    }

    /** Vertical insets shift tabletop hinge bounds before upper and lower panes are sized. */
    @Test
    fun `insets shift horizontal hinge geometry before pane sizing`() {
        val hinge = adaptiveTestHinge(
            topDp = 320f,
            bottomDp = 360f,
            orientation = ShellHingeOrientation.HORIZONTAL,
        )
        val contentWindow = ShellAdaptive.windowInsideInsets(
            window = adaptiveTestWindow(width = 700f, heightDp = 700f, hinge = hinge),
            leftDp = 10f,
            topDp = 20f,
            rightDp = 30f,
            bottomDp = 40f,
        )
        val layout = ReaderAdaptivePlanner.readerLayout(contentWindow)

        assertEquals(640f, contentWindow.heightDp, 0.0001f)
        assertEquals(300f, contentWindow.hinge?.topDp ?: 0f, 0.0001f)
        assertEquals(340f, contentWindow.hinge?.bottomDp ?: 0f, 0.0001f)
        assertEquals(300f, layout.primaryWeight, 0.0001f)
        assertEquals(300f, layout.secondaryWeight, 0.0001f)
        assertEquals(40f, layout.gapDp, 0.0001f)
    }
}
