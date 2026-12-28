package com.tanah.daily929.dev.reader.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Host pins of the pure verified-landing geometry shared with the reference implementation. */
internal class SearchMatchLandingMathTest {
    @Test
    fun `pasuk alignment accepts end of list visibility instead of oscillating`() {
        assertEquals(
            0f,
            SearchMatchLandingMath.pasukAlignmentDelta(
                rowTop = 500f,
                targetTop = 48f,
                viewportBottom = 700f,
                canScrollDown = false,
            ),
        )
        assertEquals(
            52f,
            SearchMatchLandingMath.pasukAlignmentDelta(
                rowTop = 100f,
                targetTop = 48f,
                viewportBottom = 700f,
                canScrollDown = true,
            ),
        )
    }

    @Test
    fun `match target is 96 dips below the readable top when the dock leaves room`() {
        assertEquals(
            144f,
            SearchMatchLandingMath.matchTargetTop(
                matchHeight = 20f,
                top = 48f,
                bottom = 700f,
                margin = 96f,
                alignmentTolerance = 1f,
            ),
        )
    }

    @Test
    fun `match target never drops below the 96 dip landing band`() {
        assertEquals(
            144f,
            SearchMatchLandingMath.matchTargetTop(
                matchHeight = 20f,
                top = 48f,
                bottom = 600f,
                margin = 96f,
                alignmentTolerance = 1f,
            ),
        )
    }

    @Test
    fun `match target clamps to the readable top when even the band cannot fit`() {
        assertEquals(
            48f,
            SearchMatchLandingMath.matchTargetTop(
                matchHeight = 20f,
                top = 48f,
                bottom = 60f,
                margin = 96f,
                alignmentTolerance = 1f,
            ),
        )
    }

    @Test
    fun `very long matches count readable when their head starts at the viewport top`() {
        assertTrue(
            SearchMatchLandingMath.matchIsReadable(
                matchTop = 49f,
                matchBottom = 1200f,
                top = 48f,
                bottom = 700f,
                alignmentTolerance = 1f,
            ),
        )
        assertFalse(
            SearchMatchLandingMath.matchIsReadable(
                matchTop = 60f,
                matchBottom = 1200f,
                top = 48f,
                bottom = 700f,
                alignmentTolerance = 1f,
            ),
        )
    }

    @Test
    fun `match measurement is full height only while the bottom dock overlaps`() {
        assertEquals(
            120f,
            SearchMatchLandingMath.measuredMatchBottom(
                matchTop = 100f,
                matchBottom = 120f,
                dockOverlaps = true,
                alignmentTolerance = 1f,
            ),
        )
        assertEquals(
            101f,
            SearchMatchLandingMath.measuredMatchBottom(
                matchTop = 100f,
                matchBottom = 120f,
                dockOverlaps = false,
                alignmentTolerance = 1f,
            ),
        )
    }

    @Test
    fun `name and match fit requires the full gap plus landing margin`() {
        assertTrue(SearchMatchLandingMath.nameAndMatchFit(gap = 500f, top = 48f, bottom = 700f, margin = 96f))
        assertFalse(SearchMatchLandingMath.nameAndMatchFit(gap = 557f, top = 48f, bottom = 700f, margin = 96f))
    }

    @Test
    fun `perush correction keeps fitted name visible or accepts proven non fit`() {
        val fitted = measurement(matchReadable = true, nameVisible = false, nameAndMatchFit = true)
        val notFitted = measurement(matchReadable = true, nameVisible = false, nameAndMatchFit = false)
        val alreadyVisible = measurement(matchReadable = true, nameVisible = true, nameAndMatchFit = true)

        assertEquals(220f, PerushLandingMeasurementMath.correction(fitted).targetScroll)
        assertTrue(PerushLandingMeasurementMath.correction(notFitted).stable)
        assertTrue(PerushLandingMeasurementMath.correction(alreadyVisible).stable)
    }

    @Test
    fun `perush correction targets the match itself until it is readable`() {
        val correction = PerushLandingMeasurementMath.correction(
            measurement(matchReadable = false, nameVisible = false, nameAndMatchFit = true),
        )

        assertFalse(correction.stable)
        assertEquals(340f, correction.targetScroll)
    }

    private fun measurement(
        matchReadable: Boolean,
        nameVisible: Boolean,
        nameAndMatchFit: Boolean,
    ) = PerushLandingMeasurement(
        matchReadable = matchReadable,
        nameVisible = nameVisible,
        nameAndMatchFit = nameAndMatchFit,
        nameTargetScroll = 220f,
        matchTargetScroll = 340f,
    )
}
