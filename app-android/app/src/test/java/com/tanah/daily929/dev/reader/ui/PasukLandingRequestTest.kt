package com.tanah.daily929.dev.reader.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

internal class PasukLandingRequestTest {
    @Test
    fun `scrolling in Tikkun Korim supersedes a link queued for pasuk rows`() {
        val request = PasukLandingRequest().apply { target = ReaderLandingTarget.Pasuk(11) }

        assertNull(request.takeIfReady(ready = false))
        assertEquals(19, request.positionToSave(19, ReaderAnchorChange.MOVEMENT))

        assertNull(request.takeIfReady(ready = true))
    }

    @Test
    fun `layout measurement does not cancel a landing while rows load`() {
        val request = PasukLandingRequest().apply { target = ReaderLandingTarget.Pasuk(11) }

        assertNull(request.takeIfReady(ready = false))
        assertNull(request.positionToSave(1, ReaderAnchorChange.MEASUREMENT))

        assertEquals(ReaderLandingTarget.Pasuk(11), request.takeIfReady(ready = true))
        assertNull(request.takeIfReady(ready = true))
    }

    @Test
    fun `layout clamping after changing Shnayim Mikra keeps a queued pasuk link`() {
        val request = PasukLandingRequest().apply { target = ReaderLandingTarget.Pasuk(11) }

        assertNull(request.positionToSave(23, ReaderAnchorChange.LAYOUT))

        assertEquals(ReaderLandingTarget.Pasuk(11), request.takeIfReady(ready = true))
    }

    @Test
    fun `layout keeps an intentional anchor but can save a position when none exists`() {
        val request = PasukLandingRequest()

        assertEquals(2, request.positionToSave(1, ReaderAnchorChange.LAYOUT, durableAnchor = 2))
        assertEquals(1, request.positionToSave(1, ReaderAnchorChange.LAYOUT))
        assertEquals(3, request.positionToSave(3, ReaderAnchorChange.MOVEMENT, durableAnchor = 2))

        request.target = ReaderLandingTarget.Pasuk(11)
        assertNull(request.positionToSave(1, ReaderAnchorChange.LAYOUT, durableAnchor = 2))
        assertEquals(ReaderLandingTarget.Pasuk(11), request.takeIfReady(ready = true))
    }

    @Test
    fun `scroll to beginning saves the new position after the menu moves the viewport`() {
        val request = PasukLandingRequest()
        assertEquals(19, request.positionToSave(19, ReaderAnchorChange.MOVEMENT))

        assertEquals(1, request.positionToSave(1, ReaderAnchorChange.MOVEMENT))
    }

    @Test
    fun `keyboard and accessibility viewport movements save the reached pasuk without a touch gesture`() {
        val request = PasukLandingRequest()

        assertEquals(14, request.positionToSave(14, ReaderAnchorChange.MOVEMENT))
        assertEquals(20, request.positionToSave(20, ReaderAnchorChange.MOVEMENT))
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

        assertEquals(19, request.positionToSave(19, ReaderAnchorChange.MOVEMENT))

        assertNull(request.takeIfReady(ready = true))
    }
}
