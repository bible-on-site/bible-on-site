package com.tanah.daily929.dev.reader.ui

import org.junit.Assert.assertEquals
import org.junit.Test

private const val POSITION = 70
private const val WIDTH = 1_000
private const val DRAG = 250f

/** The physical slot projection behind the RTL perek swipe preview. */
class PerekCarouselGeometryTest {

    /** A leftward drag brings the next perek toward the viewport and pushes the previous away. */
    @Test
    fun `leftward drag previews the next perek`() {
        assertEquals(WIDTH, PerekCarouselGeometry.pageLeft(POSITION, POSITION + 1, WIDTH, 0f))
        assertEquals(
            WIDTH - DRAG.toInt(),
            PerekCarouselGeometry.pageLeft(POSITION, POSITION + 1, WIDTH, DRAG),
        )
        assertEquals(
            -WIDTH - DRAG.toInt(),
            PerekCarouselGeometry.pageLeft(POSITION, POSITION - 1, WIDTH, DRAG),
        )
    }

    /** A rightward drag brings the previous perek toward the viewport and pushes the next away. */
    @Test
    fun `rightward drag previews the previous perek`() {
        assertEquals(
            -WIDTH + DRAG.toInt(),
            PerekCarouselGeometry.pageLeft(POSITION, POSITION - 1, WIDTH, -DRAG),
        )
        assertEquals(
            WIDTH + DRAG.toInt(),
            PerekCarouselGeometry.pageLeft(POSITION, POSITION + 1, WIDTH, -DRAG),
        )
    }
}
