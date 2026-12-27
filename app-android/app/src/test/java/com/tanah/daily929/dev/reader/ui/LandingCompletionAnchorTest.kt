package com.tanah.daily929.dev.reader.ui

import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
import org.junit.Assert.assertEquals
import org.junit.Test

internal class LandingCompletionAnchorTest {
    @Test
    fun `landing completion keeps the target copy when measurement clamps to another shnayim copy`() {
        val target = ReaderLandingTarget.Pasuk(11, 625, 1)

        assertEquals(target.anchor, landingCompletionAnchor(target, PasukViewportAnchor(11, 625, 0)))
        assertEquals(target.anchor, landingCompletionAnchor(target, PasukViewportAnchor(11, 620, 0)))
    }

    @Test
    fun `landing completion does not advance past intentional targets`() {
        val target = ReaderLandingTarget.Pasuk(11, 625, 1)
        val measuredInsideTarget = PasukViewportAnchor(11, 620, 1)
        val perushTarget = ReaderLandingTarget.Perush(
            pasukNumber = 11,
            perushId = 1,
            noteText = "הערה",
            noteIdx = 0,
            searchPhrase = "הערה",
        )

        assertEquals(target.anchor, landingCompletionAnchor(target, PasukViewportAnchor(10, 900)))
        assertEquals(measuredInsideTarget, landingCompletionAnchor(target, measuredInsideTarget))
        assertEquals(PasukViewportAnchor(11), landingCompletionAnchor(perushTarget, PasukViewportAnchor(12, 0)))
    }
}
