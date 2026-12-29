package com.tanah.daily929.dev.reader.ui

import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
import org.junit.Assert.assertEquals
import org.junit.Test

internal class LandingCompletionAnchorTest {
    @Test
    fun `search landing saves the chosen pasuk when the viewport reports its neighbor`() {
        val target = ReaderLandingTarget.Pasuk(21)
        val completed = landingCompletionAnchor(target, PasukViewportAnchor(20, 990)) { true }

        assertEquals(target.anchor, completed)
        assertEquals(completed, PasukLandingRequest().positionToSave(completed, ReaderAnchorChange.LANDING))
    }

    @Test
    fun `landing completion keeps the target copy when measurement clamps to another shnayim copy`() {
        val target = ReaderLandingTarget.Pasuk(11, 625, 1)

        assertEquals(target.anchor, landingCompletionAnchor(target, PasukViewportAnchor(11, 625, 0)) { true })
        assertEquals(target.anchor, landingCompletionAnchor(target, PasukViewportAnchor(11, 620, 0)) { true })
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

        assertEquals(target.anchor, landingCompletionAnchor(target, PasukViewportAnchor(10, 900)) { true })
        assertEquals(measuredInsideTarget, landingCompletionAnchor(target, measuredInsideTarget) { true })
        val otherPasuk = PasukViewportAnchor(12, 0)
        assertEquals(PasukViewportAnchor(11), landingCompletionAnchor(perushTarget, otherPasuk) { true })
    }

    @Test
    fun `landing completion drops a target copy the display no longer renders`() {
        val target = ReaderLandingTarget.Pasuk(11, 625, 1)
        val onlyFirstCopy = { copyIndex: Int -> copyIndex == 0 }
        val onlyRendering = PasukViewportAnchor(11, 625, 0)

        assertEquals(onlyRendering, landingCompletionAnchor(target, onlyRendering, onlyFirstCopy))
        assertEquals(
            PasukViewportAnchor(11, 625),
            landingCompletionAnchor(target, PasukViewportAnchor(10, 900, 0), onlyFirstCopy),
        )
    }
}
