package com.tanah.daily929.dev.articles

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Host coverage of the primary MAUI media-segmentation contract cases. */
class HtmlMediaExtractorSegmentsTest {
    /** Null input produces no segments. */
    @Test
    fun `extractSegments returns empty collection when html is null`() {
        assertTrue(HtmlMediaExtractor.extractSegments(null).isEmpty())
    }

    /** Empty input produces no segments. */
    @Test
    fun `extractSegments returns empty collection when html is empty`() {
        assertTrue(HtmlMediaExtractor.extractSegments("").isEmpty())
    }

    /** Whitespace input produces no segments. */
    @Test
    fun `extractSegments returns empty collection when html is whitespace only`() {
        assertTrue(HtmlMediaExtractor.extractSegments("   \t\r\n").isEmpty())
    }

    /** Media-free input remains one HTML segment. */
    @Test
    fun `extractSegments returns a single html segment when there is no media`() {
        val segments = HtmlMediaExtractor.extractSegments("<p>Hello <strong>world</strong></p>")
        assertEquals(1, segments.size)
        assertEquals(ArticleSegmentKind.HTML, segments[0].kind)
        assertTrue(segments[0].html.orEmpty().contains("Hello"))
        assertTrue(segments[0].html.orEmpty().contains("world"))
        assertNull(segments[0].mediaUrl)
        assertNull(segments[0].mediaType)
    }

    /** Divider-only input is classified even without media. */
    @Test
    fun `extractSegments classifies divider only html even without media`() {
        val segments = HtmlMediaExtractor.extractSegments("""  <hr class="section-break" />  """)
        assertEquals(1, segments.size)
        assertEquals(ArticleSegmentKind.HORIZONTAL_RULE, segments[0].kind)
        assertNull(segments[0].html)
    }

    /** A child source supplies the video URL and MIME metadata. */
    @Test
    fun `extractSegments extracts video segment using child source element url`() {
        val url = "https://example.com/clip.mp4"
        val html = """<p>Before</p><video controls><source src="$url" type="video/mp4"></video><p>After</p>"""
        val segments = HtmlMediaExtractor.extractSegments(html)
        assertEquals(3, segments.size)
        assertEquals(ArticleSegmentKind.HTML, segments[0].kind)
        assertTrue(segments[0].html.orEmpty().contains("Before"))
        assertEquals(
            ArticleContentSegment(
                ArticleSegmentKind.MEDIA,
                mediaUrl = url,
                mediaType = ArticleMediaType.VIDEO,
                mimeType = "video/mp4",
            ),
            segments[1],
        )
        assertEquals(ArticleSegmentKind.HTML, segments[2].kind)
        assertTrue(segments[2].html.orEmpty().contains("After"))
    }

    /** Audio extraction marks the media type as audio. */
    @Test
    fun `extractSegments extracts audio segment and sets media type to audio`() {
        val url = "https://example.com/track.mp3"
        val html = """<h2>Listen</h2><audio controls="controls"><source src="$url"></audio>"""
        val segments = HtmlMediaExtractor.extractSegments(html)
        assertEquals(2, segments.size)
        assertEquals(ArticleSegmentKind.HTML, segments[0].kind)
        assertTrue(segments[0].html.orEmpty().contains("Listen"))
        assertEquals(
            ArticleContentSegment(ArticleSegmentKind.MEDIA, mediaUrl = url, mediaType = ArticleMediaType.AUDIO),
            segments[1],
        )
    }

    /** The canonical lesson article ordering splits text, video, heading and audio. */
    @Test
    fun `extractSegments splits mixed text video br heading and audio like article 503`() {
        val mp4 = "$LESSON_MEDIA_BASE.mp4"
        val mp3 = "$LESSON_MEDIA_BASE.mp3"
        val html = """<h1>שיעור לפרק א'</h1><h2>לצפייה</h2>""" +
            """<video id="movie" autoplay="autoplay" width="100%" height="" preload="" controls="">""" +
            """<source id="srcMp4" src="$mp4"></video><br><h2>להאזנה</h2>""" +
            """<audio controls="controls"><source src="$mp3"></audio>"""
        val segments = HtmlMediaExtractor.extractSegments(html)
        assertEquals(4, segments.size)
        assertEquals(ArticleSegmentKind.HTML, segments[0].kind)
        assertTrue(segments[0].html.orEmpty().contains("שיעור לפרק א'"))
        assertTrue(segments[0].html.orEmpty().contains("לצפייה"))
        assertEquals(
            ArticleContentSegment(ArticleSegmentKind.MEDIA, mediaUrl = mp4, mediaType = ArticleMediaType.VIDEO),
            segments[1],
        )
        assertEquals(ArticleSegmentKind.HTML, segments[2].kind)
        assertTrue(segments[2].html.orEmpty().contains("להאזנה"))
        assertEquals(
            ArticleContentSegment(ArticleSegmentKind.MEDIA, mediaUrl = mp3, mediaType = ArticleMediaType.AUDIO),
            segments[3],
        )
    }

    /** A direct source attribute wins without needing a child source. */
    @Test
    fun `extractSegments reads video url from src attribute when present`() {
        val url = "https://cdn.example.com/direct.mp4"
        val segments = HtmlMediaExtractor.extractSegments(
            """<video src="$url" controls><source src="https://cdn.example.com/child.mp4"></video>""",
        )
        assertEquals(
            listOf(ArticleContentSegment(ArticleSegmentKind.MEDIA, mediaUrl = url, mediaType = ArticleMediaType.VIDEO)),
            segments,
        )
    }

    /** Poster metadata is retained for the native surface. */
    @Test
    fun `extractSegments retains poster metadata when present`() {
        val segments = HtmlMediaExtractor.extractSegments(
            """<video src="https://example.com/clip.mp4" poster="https://example.com/poster.jpg"></video>""",
        )
        assertEquals("https://example.com/poster.jpg", segments.single().posterUrl)
    }
}

private const val LESSON_MEDIA_BASE = "https://bible-on-site-assets.s3.il-central-1.amazonaws.com/articles/188/" +
    "יהושע פרק א - הרב זמיר ינון"
