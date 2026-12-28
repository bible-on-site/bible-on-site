package com.tanah.daily929.dev.reader.ui

import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

internal class PasukLandingRequestTest {
    @Test
    fun `scripture landing targets preserve their measured shnayim copy`() {
        val target = ReaderLandingTarget.Pasuk(11, 625, 1)

        assertEquals(PasukViewportAnchor(11, 625, 1), target.anchor)
    }

    @Test
    fun `scrolling in Tikkun Korim supersedes a link queued for pasuk rows`() {
        val request = PasukLandingRequest().apply { target = ReaderLandingTarget.Pasuk(11, 625) }
        val movement = anchor(19, 120)

        assertNull(request.takeIfReady(ready = false))
        assertEquals(movement, request.positionToSave(movement, ReaderAnchorChange.MOVEMENT))

        assertNull(request.takeIfReady(ready = true))
    }

    @Test
    fun `layout measurement does not cancel a landing while rows load`() {
        val target = ReaderLandingTarget.Pasuk(11, 625)
        val request = PasukLandingRequest().apply { this.target = target }

        assertNull(request.takeIfReady(ready = false))
        assertNull(request.positionToSave(anchor(1, 0), ReaderAnchorChange.MEASUREMENT))

        assertEquals(target, request.takeIfReady(ready = true))
        assertNull(request.takeIfReady(ready = true))
    }

    @Test
    fun `layout clamping after changing Shnayim Mikra keeps a queued pasuk link`() {
        val target = ReaderLandingTarget.Pasuk(11)
        val request = PasukLandingRequest().apply { this.target = target }

        assertNull(request.positionToSave(anchor(23, 990), ReaderAnchorChange.LAYOUT))

        assertEquals(target, request.takeIfReady(ready = true))
    }

    @Test
    fun `layout keeps an intentional anchor but can save a position when none exists`() {
        val request = PasukLandingRequest()
        val durable = anchor(2, 800)
        val measured = anchor(1, 100)
        val movement = anchor(3, 350)
        val target = ReaderLandingTarget.Pasuk(11, 625)

        assertEquals(durable, request.positionToSave(measured, ReaderAnchorChange.LAYOUT, durableAnchor = durable))
        assertEquals(measured, request.positionToSave(measured, ReaderAnchorChange.LAYOUT))
        assertEquals(movement, request.positionToSave(movement, ReaderAnchorChange.MOVEMENT, durableAnchor = durable))

        request.target = target
        assertNull(request.positionToSave(measured, ReaderAnchorChange.LAYOUT, durableAnchor = durable))
        assertEquals(target, request.takeIfReady(ready = true))
    }

    @Test
    fun `stale landing completion does not cancel a newer same perek target`() {
        val request = PasukLandingRequest()
        val first = ReaderLandingTarget.Pasuk(3)
        val replacement = ReaderLandingTarget.Pasuk(20)

        request.target = first
        assertEquals(first, request.takeIfReady(ready = true))
        request.target = replacement

        assertNull(request.positionToSave(anchor(3, 0), ReaderAnchorChange.LANDING))
        assertEquals(replacement, request.takeIfReady(ready = true))
    }

    @Test
    fun `completed landings save measured positions after their target is consumed`() {
        val request = PasukLandingRequest().apply { target = ReaderLandingTarget.Pasuk(11, 625) }
        val landed = anchor(11, 620)

        assertEquals(ReaderLandingTarget.Pasuk(11, 625), request.takeIfReady(ready = true))
        assertEquals(landed, request.positionToSave(landed, ReaderAnchorChange.LANDING))
        assertEquals(landed, PasukLandingRequest().positionToSave(landed, ReaderAnchorChange.LANDING))
        assertNull(request.takeIfReady(ready = true))
    }

    @Test
    fun `scroll to beginning saves the new position after the menu moves the viewport`() {
        val request = PasukLandingRequest()
        assertEquals(anchor(19, 450), request.positionToSave(anchor(19, 450), ReaderAnchorChange.MOVEMENT))

        assertEquals(anchor(1, 0), request.positionToSave(anchor(1, 0), ReaderAnchorChange.MOVEMENT))
    }

    @Test
    fun `keyboard and accessibility viewport movements save the reached pasuk without a touch gesture`() {
        val request = PasukLandingRequest()

        assertEquals(anchor(14, 10), request.positionToSave(anchor(14, 10), ReaderAnchorChange.MOVEMENT))
        assertEquals(anchor(20, 20), request.positionToSave(anchor(20, 20), ReaderAnchorChange.MOVEMENT))
    }

    @Test
    fun `user movement supersedes an exact perush landing before it settles`() {
        val request = PasukLandingRequest().apply {
            target = ReaderLandingTarget.Perush(
                pasukNumber = 11,
                perushId = 1,
                noteText = "הערה",
                noteIdx = 0,
                searchPhrase = "הערה",
            )
        }
        val movement = anchor(19, 120)

        assertEquals(movement, request.positionToSave(movement, ReaderAnchorChange.MOVEMENT))

        assertNull(request.takeIfReady(ready = true))
    }

}

private fun anchor(pasukNum: Int, fractionMilli: Int? = null) = PasukViewportAnchor(pasukNum, fractionMilli)
