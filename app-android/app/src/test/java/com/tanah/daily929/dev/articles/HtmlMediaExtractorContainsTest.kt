package com.tanah.daily929.dev.articles

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Host coverage of the MAUI `ContainsMedia` fast-path contract. */
class HtmlMediaExtractorContainsTest {
    /** Null input contains no media. */
    @Test
    fun `containsMedia returns false when html is null`() {
        assertFalse(HtmlMediaExtractor.containsMedia(null))
    }

    /** Empty input contains no media. */
    @Test
    fun `containsMedia returns false when html is empty`() {
        assertFalse(HtmlMediaExtractor.containsMedia(""))
    }

    /** Whitespace input contains no media. */
    @Test
    fun `containsMedia returns false when html is whitespace only`() {
        assertFalse(HtmlMediaExtractor.containsMedia("   \t\r\n"))
    }

    /** Ordinary markup does not count as media. */
    @Test
    fun `containsMedia returns false for text and markup without video or audio tags`() {
        assertFalse(HtmlMediaExtractor.containsMedia("<p>Plain text</p><div>no media here</div>"))
    }

    /** A video element counts as media. */
    @Test
    fun `containsMedia returns true when html contains a video element`() {
        val html = """<p>intro</p><video><source src="https://example.com/a.mp4"></video>"""
        assertTrue(HtmlMediaExtractor.containsMedia(html))
    }

    /** An audio element counts as media. */
    @Test
    fun `containsMedia returns true when html contains an audio element`() {
        val html = """<audio controls><source src="https://example.com/a.mp3"></audio>"""
        assertTrue(HtmlMediaExtractor.containsMedia(html))
    }

    /** Video and audio together count as media. */
    @Test
    fun `containsMedia returns true when html contains both video and audio elements`() {
        val html = """<video><source src="https://example.com/a.mp4"></video>""" +
            """<audio><source src="https://example.com/a.mp3"></audio>"""
        assertTrue(HtmlMediaExtractor.containsMedia(html))
    }

    /** The video fast path is case-insensitive. */
    @Test
    fun `containsMedia matches video tag opening case insensitively`() {
        assertTrue(HtmlMediaExtractor.containsMedia("""<VIDEO src="x"></VIDEO>"""))
    }

    /** The audio fast path is case-insensitive. */
    @Test
    fun `containsMedia matches audio tag opening case insensitively`() {
        assertTrue(HtmlMediaExtractor.containsMedia("""<AUDIO src="x"></AUDIO>"""))
    }
}
