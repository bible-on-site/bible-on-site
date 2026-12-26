package com.tanah.daily929.dev.search.ui

import org.junit.Assert.assertEquals
import org.junit.Test

/** Decode-sampling contract of author thumbnails. */
internal class SearchThumbnailSamplingTest {
    @Test
    fun `sample size halves only while both dimensions stay above the row target`() {
        assertEquals(1, SearchThumbnailSampling.sampleSize(width = 200, height = 200, target = 144))
        assertEquals(2, SearchThumbnailSampling.sampleSize(width = 400, height = 400, target = 144))
        assertEquals(8, SearchThumbnailSampling.sampleSize(width = 1200, height = 1200, target = 144))
    }

    @Test
    fun `one narrow dimension prevents a sample that would underflow it`() {
        assertEquals(1, SearchThumbnailSampling.sampleSize(width = 1000, height = 160, target = 144))
        assertEquals(2, SearchThumbnailSampling.sampleSize(width = 1000, height = 400, target = 144))
    }
}
