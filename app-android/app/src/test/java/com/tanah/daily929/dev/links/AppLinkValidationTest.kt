package com.tanah.daily929.dev.links

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** /929 deep-link validation — boundary and malformed-input handling exactly as specified. */
class AppLinkValidationTest {

    /** Both declared hosts carry the same grammar, including trailing slashes. */
    @Test
    fun `both app link hosts accept a trailing slash and prefer the query anchor`() {
        for (host in listOf("xn--febl3a.com", "xn--febl3a.co.il")) {
            assertEquals(AppLink.Target(154, pasukNumber = 3), AppLink.parse("https://$host/929/154/?pasuk=3#pasuk-4"))
        }
    }

    /** The query takes precedence only if it contains a valid anchor. */
    @Test
    fun `an invalid query anchor falls back to a valid fragment anchor`() {
        assertEquals(
            AppLink.Target(929, pasukNumber = 4),
            AppLink.parse("https://xn--febl3a.com/929/929?pasuk=0#pasuk-4"),
        )
        assertEquals(AppLink.Target(1), AppLink.parse("https://xn--febl3a.com/929/1?pasuk=-1#pasuk-0"))
    }

    /** Android's broad path prefix is not enough to make a link routable. */
    @Test
    fun `the manifest prefix alone is not a perek path`() {
        assertNull(AppLink.parse("https://xn--febl3a.com/9290/154?pasuk=3"))
        assertNull(AppLink.parse("https://xn--febl3a.com/929/?pasuk=3"))
    }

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
