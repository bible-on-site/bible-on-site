package com.tanah.daily929.dev.links

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** /929 deep-link validation — boundary and malformed-input handling exactly as specified. */
class AppLinkValidationTest {

    /** Perek ids outside 1-929 reject. */
    @Test
    fun `perek ids outside 1-929 reject`() {
        assertNull(AppLink.parse("https://xn--febl3a.com/929/0"))
        assertNull(AppLink.parse("https://xn--febl3a.com/929/930"))
    }

    /** Non-numeric and missing segments reject. */
    @Test
    fun `non-numeric and missing segments reject`() {
        assertNull(AppLink.parse("https://xn--febl3a.com/929/abc"))
        assertNull(AppLink.parse("https://xn--febl3a.com/929"))
        assertNull(AppLink.parse("https://xn--febl3a.com/other/5"))
    }

    /** Non-positive article ids drop the article but keep the perek. */
    @Test
    fun `non-positive article ids drop the article but keep the perek`() {
        val target = AppLink.parse("https://xn--febl3a.com/929/5/0")
        assertEquals(AppLink.Target(perekId = 5), target)
    }

    /** Null and malformed urls reject cleanly. */
    @Test
    fun `null and malformed urls reject cleanly`() {
        assertNull(AppLink.parse(null))
        assertNull(AppLink.parse("not a url"))
        assertNull(AppLink.parse(""))
    }
}
