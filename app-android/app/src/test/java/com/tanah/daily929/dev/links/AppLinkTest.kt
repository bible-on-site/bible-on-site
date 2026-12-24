package com.tanah.daily929.dev.links

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The /929 deep-link grammar — acceptance and leniency exactly as specified. */
class AppLinkTest {

    /** A plain perek link parses. */
    @Test
    fun `a plain perek link parses`() {
        val target = AppLink.parse("https://xn--febl3a.com/929/123")
        assertEquals(AppLink.Target(perekId = 123), target)
    }

    /** The second numeric segment is the article id. */
    @Test
    fun `the second numeric segment is the article id`() {
        val target = AppLink.parse("https://xn--febl3a.co.il/929/123/456")
        assertEquals(AppLink.Target(perekId = 123, articleId = 456), target)
    }

    /** The pasuk query anchor parses. */
    @Test
    fun `the pasuk query anchor parses`() {
        val target = AppLink.parse("https://xn--febl3a.com/929/123?pasuk=7")
        assertEquals(AppLink.Target(perekId = 123, pasukNumber = 7), target)
    }

    /** The pasuk fragment anchor parses. */
    @Test
    fun `the pasuk fragment anchor parses`() {
        val target = AppLink.parse("https://xn--febl3a.com/929/123#pasuk-9")
        assertEquals(AppLink.Target(perekId = 123, pasukNumber = 9), target)
    }

    /** Article links drop the pasuk anchor. */
    @Test
    fun `article links drop the pasuk anchor`() {
        val target = AppLink.parse("https://xn--febl3a.com/929/123/456?pasuk=7")
        assertEquals(AppLink.Target(perekId = 123, articleId = 456, pasukNumber = null), target)
    }

    /** Unicode Hebrew IDN links parse leniently. */
    @Test
    fun `unicode Hebrew IDN links parse leniently`() {
        val target = AppLink.parse("https://תנך.com/929/42")
        assertEquals(AppLink.Target(perekId = 42), target)
    }

    /** The host is not validated by the parser — that is the intent filter's job. */
    @Test
    fun `the host is not validated by the parser — that is the intent filter's job`() {
        val target = AppLink.parse("https://example.org/929/5")
        assertEquals(
            "matching MAUI, any host carrying the /929 grammar parses — Android filters hosts upstream",
            AppLink.Target(perekId = 5),
            target,
        )
    }
}
