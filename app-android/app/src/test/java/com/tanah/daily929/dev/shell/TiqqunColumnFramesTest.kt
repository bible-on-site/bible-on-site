package com.tanah.daily929.dev.shell

import com.tanah.daily929.dev.shell.parasha.SIDE_GAP_EMS
import com.tanah.daily929.dev.shell.parasha.TIQQUN_COLUMN_EMS
import com.tanah.daily929.dev.shell.parasha.TiqqunView
import com.tanah.daily929.dev.shell.parasha.tiqqunColumnFrames
import org.junit.Assert.assertEquals
import org.junit.Test

/** Geometry of the pointed and written columns on a tiqqun page. */
class TiqqunColumnFramesTest {
    /** Side-by-side columns each keep the single-column width inside the page margins. */
    @Test
    fun bothSidesShareTheColumnWidthInsideTheMargins() {
        val canvasWidth = LETTER * (TIQQUN_COLUMN_EMS * 2 + SIDE_GAP_EMS) + NOTE + END
        val frames = tiqqunColumnFrames(TiqqunView.BOTH, canvasWidth, LETTER, NOTE)
        val pointed = checkNotNull(frames.pointed)
        val written = checkNotNull(frames.written)

        assertEquals(LETTER * TIQQUN_COLUMN_EMS, pointed.width, TOLERANCE)
        assertEquals(pointed.width, written.width, TOLERANCE)
        assertEquals(canvasWidth - NOTE, pointed.right, TOLERANCE)
        assertEquals(END, written.right - written.width, TOLERANCE)
        assertEquals(pointed.right - pointed.width - LETTER * SIDE_GAP_EMS, written.right, TOLERANCE)
    }

    /** A tap between the single-sided modes changes the text, not the column's place. */
    @Test
    fun singleSidesKeepTheSameColumnPlace() {
        val canvasWidth = LETTER * TIQQUN_COLUMN_EMS + NOTE + END
        val scroll = checkNotNull(tiqqunColumnFrames(TiqqunView.SCROLL, canvasWidth, LETTER, NOTE).written)
        val pointed = checkNotNull(tiqqunColumnFrames(TiqqunView.POINTED, canvasWidth, LETTER, NOTE).pointed)

        assertEquals(scroll.right, pointed.right, TOLERANCE)
        assertEquals(scroll.width, pointed.width, TOLERANCE)
    }

    private companion object {
        const val LETTER = 10f
        const val NOTE = 34f
        const val END = 12f
        const val TOLERANCE = 0.01f
    }
}
