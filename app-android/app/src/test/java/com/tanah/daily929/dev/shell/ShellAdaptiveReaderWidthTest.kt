package com.tanah.daily929.dev.shell

import org.junit.Assert.assertEquals
import org.junit.Test

/** Host coverage for reader spread activation after rail subtraction and text magnification. */
class ShellAdaptiveReaderWidthTest {

    /** Spread activation measures the reader content width after the persistent physical-right rail. */
    @Test
    fun `spread activation measures reader width after the persistent navigation rail`() {
        val fullWindow = adaptiveTestWindow(width = 800f, heightDp = 600f)
        assertEquals(fullWindow, ShellAdaptive.windowInsideNavigationRail(fullWindow, railVisible = false))
        val contentWindow = ShellAdaptive.windowInsideNavigationRail(fullWindow, railVisible = true)
        assertEquals(720f, contentWindow.widthDp, 0.001f)
        assertEquals(ReaderPaneArrangement.VERTICAL_SPREAD, ShellAdaptive.readerLayout(contentWindow).arrangement)

        val narrowerContent = ShellAdaptive.windowInsideNavigationRail(
            adaptiveTestWindow(width = 799f, heightDp = 600f),
            railVisible = true,
        )
        assertEquals(ReaderPaneArrangement.SINGLE, ShellAdaptive.readerLayout(narrowerContent).arrangement)

        val compactContent = ShellAdaptive.windowInsideNavigationRail(
            adaptiveTestWindow(width = 679f, heightDp = 600f),
            railVisible = true,
        )
        assertEquals(ShellWindowWidthClass.COMPACT, compactContent.widthClass)

        val scaledContent = ShellAdaptive.windowInsideNavigationRail(
            adaptiveTestWindow(width = 800f, heightDp = 600f).copy(fontScale = 1.1f),
            railVisible = true,
        )
        assertEquals(ReaderPaneArrangement.SINGLE, ShellAdaptive.readerLayout(scaledContent).arrangement)
    }

    /** Flat spread width scales by the live platform text scale exactly once. */
    @Test
    fun `flat spread activation scales by text size exactly once`() {
        val scaledWindow = adaptiveTestWindow(width = 750f, heightDp = 600f).copy(fontScale = 1.04f)
        assertEquals(ReaderPaneArrangement.VERTICAL_SPREAD, ShellAdaptive.readerLayout(scaledWindow).arrangement)
        assertEquals(
            ReaderPaneArrangement.SINGLE,
            ShellAdaptive.readerLayout(scaledWindow.copy(widthDp = 740f)).arrangement,
        )
    }

    /** Hinge pane floors scale with the same text magnification as flat spread activation. */
    @Test
    fun `hinge pane floors scale with text size`() {
        val verticalHinge = adaptiveTestHinge(
            leftDp = 265f,
            rightDp = 265f,
            orientation = ShellHingeOrientation.VERTICAL,
        )
        val verticalWindow = adaptiveTestWindow(width = 530f, heightDp = 700f, hinge = verticalHinge)
        assertEquals(ReaderPaneArrangement.VERTICAL_SPREAD, ShellAdaptive.readerLayout(verticalWindow).arrangement)
        assertEquals(
            ReaderPaneArrangement.SINGLE,
            ShellAdaptive.readerLayout(verticalWindow.copy(fontScale = 1.2f)).arrangement,
        )

        val horizontalHinge = adaptiveTestHinge(
            topDp = 175f,
            bottomDp = 175f,
            orientation = ShellHingeOrientation.HORIZONTAL,
        )
        val horizontalWindow = adaptiveTestWindow(width = 700f, heightDp = 350f, hinge = horizontalHinge)
        assertEquals(ReaderPaneArrangement.HORIZONTAL_SPLIT, ShellAdaptive.readerLayout(horizontalWindow).arrangement)
        assertEquals(
            ReaderPaneArrangement.SINGLE,
            ShellAdaptive.readerLayout(horizontalWindow.copy(fontScale = 1.2f)).arrangement,
        )
    }
}
