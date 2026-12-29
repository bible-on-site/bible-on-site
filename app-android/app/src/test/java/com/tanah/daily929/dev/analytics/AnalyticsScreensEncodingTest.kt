package com.tanah.daily929.dev.analytics

import org.junit.Assert.assertEquals
import org.junit.Test

/** Contract coverage for browser-compatible canonical path encoding. */
class AnalyticsScreensEncodingTest {
    /** URI encoding matches browser encodeURIComponent punctuation exceptions and uppercase UTF-8 hex. */
    @Test
    fun `uri component encoding uses uppercase utf8 hex and javascript punctuation exceptions`() {
        assertEquals(
            "a%20b%2B!~*'()%2F%5C%3F%23%25",
            AnalyticsScreens.encodeUriComponent("a b+!~*'()/\\?#%"),
        )
        assertEquals("%D7%90%D7%99%D7%A9%D7%99%D7%9D", AnalyticsScreens.encodeUriComponent("אישים"))
    }
}
