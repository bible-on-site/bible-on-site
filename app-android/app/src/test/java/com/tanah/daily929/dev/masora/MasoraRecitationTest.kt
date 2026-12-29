package com.tanah.daily929.dev.masora

import com.tanah.daily929.dev.recitation.DivisionPerekSlice
import org.junit.Assert.assertEquals
import org.junit.Test

/** Segment-accurate canonical playback slices of Masoretic units. */
class MasoraRecitationTest {
    /** Published range order is preserved and intra-pasuk 0-based edges stay attached to boundary perakim. */
    @Test
    fun `playback slices preserve range order and masoretic segment bounds`() {
        val unit = MasoraUnit(
            unitId = 9,
            seferId = 1,
            seferName = "בראשית",
            heading = "בדיקה",
            closingBreak = null,
            ranges = listOf(
                MasoraUnitRange(
                    startPerekId = 10,
                    startPasuk = 3,
                    startSegmentIndex = 1,
                    endPerekId = 11,
                    endPasuk = 2,
                    endSegmentIndex = 0,
                ),
                MasoraUnitRange(
                    startPerekId = 8,
                    startPasuk = 1,
                    startSegmentIndex = null,
                    endPerekId = 8,
                    endPasuk = 4,
                    endSegmentIndex = 2,
                ),
            ),
        )

        assertEquals(
            listOf(
                DivisionPerekSlice(
                    perekId = 10,
                    startPasuk = 3,
                    startSegmentIndex = 1,
                ),
                DivisionPerekSlice(
                    perekId = 11,
                    endPasuk = 2,
                    endSegmentIndex = 0,
                ),
                DivisionPerekSlice(
                    perekId = 8,
                    endPasuk = 4,
                    endSegmentIndex = 2,
                ),
            ),
            MasoraRecitation.playbackSlices(unit),
        )
        assertEquals("masora:9", MasoraRecitation.playbackKey(unit))
    }
}
