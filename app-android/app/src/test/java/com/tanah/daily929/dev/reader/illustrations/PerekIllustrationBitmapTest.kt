package com.tanah.daily929.dev.reader.illustrations

import org.junit.Assert.assertEquals
import org.junit.Test

/** Power-of-two decode sampling of editorial illustration pixels. */
class PerekIllustrationBitmapTest {
    /** Sampling uses the constraining dimension, not width alone. */
    @Test
    fun `decode sampling is bounded by both dimensions`() {
        assertEquals(1, illustrationSampleSize(width = 1600, height = 1600, maxWidth = 1600, maxHeight = 1600))
        assertEquals(4, illustrationSampleSize(width = 3201, height = 100, maxWidth = 1600, maxHeight = 1600))
        assertEquals(4, illustrationSampleSize(width = 100, height = 3201, maxWidth = 1600, maxHeight = 1600))
        assertEquals(4, illustrationSampleSize(width = 6400, height = 3201, maxWidth = 1600, maxHeight = 1600))
    }
}
