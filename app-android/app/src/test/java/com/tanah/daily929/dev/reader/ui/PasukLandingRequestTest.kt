package com.tanah.daily929.dev.reader.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

internal class PasukLandingRequestTest {
    @Test
    fun `scrolling in Tikkun Korim supersedes a link queued for pasuk rows`() {
        val request = PasukLandingRequest().apply { target = 11 }

        assertNull(request.takeIfReady(ready = false))
        request.onScrollAnchor(userDriven = true)

        assertNull(request.takeIfReady(ready = true))
    }

    @Test
    fun `layout measurement does not cancel a landing while rows load`() {
        val request = PasukLandingRequest().apply { target = 11 }

        assertNull(request.takeIfReady(ready = false))
        request.onScrollAnchor(userDriven = false)

        assertEquals(11, request.takeIfReady(ready = true))
        assertNull(request.takeIfReady(ready = true))
    }

    @Test
    fun `layout clamping after changing Shnayim Mikra keeps a queued pasuk link`() {
        val origin = ReaderScrollOrigin()
        val request = PasukLandingRequest()
        origin.during(userDriven = true) {
            request.onScrollAnchor(origin.userDriven)
        }
        request.target = 11

        request.onScrollAnchor(origin.userDriven)

        assertEquals(11, request.takeIfReady(ready = true))
    }
}
