package com.tanah.daily929.dev.shell

import org.junit.Assert.assertEquals
import org.junit.Test

/** Host coverage for reader spread activation after rail subtraction and text magnification. */
class ShellAdaptiveReaderWidthTest {
    /** A wide window cannot override a separating hinge with an undersized segment. */
    @Test
    fun `a wide window with an undersized hinge segment uses only the larger segment`() {
        val book = adaptiveTestHinge(leftDp = 220f, rightDp = 230f, orientation = ShellHingeOrientation.VERTICAL)
        val tabletop = adaptiveTestHinge(topDp = 140f, bottomDp = 150f, orientation = ShellHingeOrientation.HORIZONTAL)
        val window = adaptiveTestWindow(width = 900f, heightDp = 700f)

        val bookLayout = ReaderAdaptivePlanner.readerLayout(window.copy(hinge = book))
        assertEquals(ReaderPaneArrangement.SINGLE, bookLayout.arrangement)
        assertEquals(ReaderPaneInsets(leftDp = 230f), bookLayout.singlePaneInsets)

        val tabletopLayout = ReaderAdaptivePlanner.readerLayout(window.copy(hinge = tabletop))
        assertEquals(ReaderPaneArrangement.SINGLE, tabletopLayout.arrangement)
        assertEquals(ReaderPaneInsets(topDp = 150f), tabletopLayout.singlePaneInsets)
    }

    /** Larger text can invalidate each arrangement that fits at the reference scale. */
    @Test
    fun `large text collapses flat book and tabletop spreads`() {
        val window = adaptiveTestWindow(width = 900f, heightDp = 700f)
        val book = adaptiveTestHinge(leftDp = 300f, rightDp = 310f, orientation = ShellHingeOrientation.VERTICAL)
        val tabletop = adaptiveTestHinge(topDp = 200f, bottomDp = 210f, orientation = ShellHingeOrientation.HORIZONTAL)
        assertEquals(
            ReaderPaneArrangement.SINGLE,
            ReaderAdaptivePlanner.readerLayout(window.copy(fontScale = 2f)).arrangement,
        )
        assertEquals(
            ReaderPaneArrangement.SINGLE,
            ReaderAdaptivePlanner.readerLayout(window.copy(hinge = book, fontScale = 1.5f)).arrangement,
        )
        assertEquals(
            ReaderPaneArrangement.SINGLE,
            ReaderAdaptivePlanner.readerLayout(window.copy(hinge = tabletop, fontScale = 2f)).arrangement,
        )
    }

    /** Spread activation measures the reader content width after the persistent physical-right rail. */
    @Test
    fun `spread activation measures reader width after the persistent navigation rail`() {
        val fullWindow = adaptiveTestWindow(width = 584f, heightDp = 600f)
        assertEquals(fullWindow, ShellAdaptive.windowInsideNavigationRail(fullWindow, contentWidthDp = 584f))
        val contentWindow = ShellAdaptive.windowInsideNavigationRail(fullWindow, contentWidthDp = 504f)
        assertEquals(504f, contentWindow.widthDp, 0.001f)
        assertEquals(
            ReaderPaneArrangement.VERTICAL_SPREAD,
            ReaderAdaptivePlanner.readerLayout(contentWindow).arrangement,
        )

        val narrowerContent = ShellAdaptive.windowInsideNavigationRail(
            adaptiveTestWindow(width = 583f, heightDp = 600f),
            contentWidthDp = 503f,
        )
        assertEquals(ReaderPaneArrangement.SINGLE, ReaderAdaptivePlanner.readerLayout(narrowerContent).arrangement)

        val compactContent = ShellAdaptive.windowInsideNavigationRail(
            adaptiveTestWindow(width = 679f, heightDp = 600f),
            contentWidthDp = 599f,
        )
        assertEquals(ShellWindowWidthClass.COMPACT, compactContent.widthClass)

        val scaledContent = ShellAdaptive.windowInsideNavigationRail(
            fullWindow.copy(fontScale = 1.1f),
            contentWidthDp = 504f,
        )
        assertEquals(ReaderPaneArrangement.SINGLE, ReaderAdaptivePlanner.readerLayout(scaledContent).arrangement)
    }

    /** The opened foldable can fit its two panes with or without a reported flat fold. */
    @Test
    fun `opened foldable fits a spread after the rail at normal text scale`() {
        val fold = adaptiveTestHinge(leftDp = 337f, rightDp = 337f, orientation = ShellHingeOrientation.VERTICAL)
            .copy(separating = false, occluding = false)
        val opened = adaptiveTestWindow(width = 674f, heightDp = 841f)
        for (window in listOf(opened, opened.copy(hinge = fold))) {
            val content = ShellAdaptive.windowInsideNavigationRail(window, contentWidthDp = window.widthDp - 80f)
            assertEquals(594f, content.widthDp, 0.001f)
            assertEquals(ReaderPaneArrangement.VERTICAL_SPREAD, ReaderAdaptivePlanner.readerLayout(content).arrangement)
            assertEquals(
                ReaderPaneArrangement.SINGLE,
                ReaderAdaptivePlanner.readerLayout(content.copy(fontScale = 2f)).arrangement,
            )
        }
        assertEquals(
            ReaderPaneArrangement.SINGLE,
            ReaderAdaptivePlanner.readerLayout(adaptiveTestWindow(250f)).arrangement,
        )
    }

    /** Flat spread width scales by the live platform text scale exactly once. */
    @Test
    fun `flat spread activation scales by text size exactly once`() {
        val scaledWindow = adaptiveTestWindow(width = 525f, heightDp = 600f).copy(fontScale = 1.04f)
        assertEquals(
            ReaderPaneArrangement.VERTICAL_SPREAD,
            ReaderAdaptivePlanner.readerLayout(scaledWindow).arrangement,
        )
        assertEquals(
            ReaderPaneArrangement.SINGLE,
            ReaderAdaptivePlanner.readerLayout(scaledWindow.copy(widthDp = 524f)).arrangement,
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
        assertEquals(
            ReaderPaneArrangement.VERTICAL_SPREAD,
            ReaderAdaptivePlanner.readerLayout(verticalWindow).arrangement,
        )
        assertEquals(
            ReaderPaneArrangement.SINGLE,
            ReaderAdaptivePlanner.readerLayout(verticalWindow.copy(fontScale = 1.2f)).arrangement,
        )

        val horizontalHinge = adaptiveTestHinge(
            topDp = 175f,
            bottomDp = 175f,
            orientation = ShellHingeOrientation.HORIZONTAL,
        )
        val horizontalWindow = adaptiveTestWindow(width = 700f, heightDp = 350f, hinge = horizontalHinge)
        assertEquals(
            ReaderPaneArrangement.HORIZONTAL_SPLIT,
            ReaderAdaptivePlanner.readerLayout(horizontalWindow).arrangement,
        )
        assertEquals(
            ReaderPaneArrangement.SINGLE,
            ReaderAdaptivePlanner.readerLayout(horizontalWindow.copy(fontScale = 1.2f)).arrangement,
        )
    }
}
