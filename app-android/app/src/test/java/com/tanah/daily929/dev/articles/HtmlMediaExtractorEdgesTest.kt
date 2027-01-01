package com.tanah.daily929.dev.articles

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Host coverage of source-less, nested, divider and embed edge cases in media extraction. */
class HtmlMediaExtractorEdgesTest {
    /** Media elements with missing or whitespace-only source URLs are skipped. */
    @Test
    fun `extractSegments skips media element when no source url can be resolved`() {
        val segments = HtmlMediaExtractor.extractSegments(
            """<p>Intro</p><video controls></video><audio src="   "></audio>""" +
                """<video><source src="&#32;"></source></video><p>Outro</p>""",
        )
        assertEquals(2, segments.size)
        assertEquals(ArticleSegmentKind.HTML, segments[0].kind)
        assertTrue(segments[0].html.orEmpty().contains("Intro"))
        assertEquals(ArticleSegmentKind.HTML, segments[1].kind)
        assertTrue(segments[1].html.orEmpty().contains("Outro"))
    }

    /** A URL-less sole video disappears completely. */
    @Test
    fun `extractSegments produces empty list when video has no resolvable url and no other content`() {
        assertTrue(HtmlMediaExtractor.extractSegments("<video></video>").isEmpty())
    }

    /** Nested wrappers do not hide a video element. */
    @Test
    fun `extractSegments extracts media nested inside div`() {
        val url = "https://example.com/nested.mp4"
        val html = """<p>Before</p><div class="player"><video src="$url" controls></video></div><p>After</p>"""
        val segments = HtmlMediaExtractor.extractSegments(html)
        assertEquals(3, segments.size)
        assertEquals(ArticleSegmentKind.HTML, segments[0].kind)
        assertTrue(segments[0].html.orEmpty().contains("Before"))
        assertEquals(
            ArticleContentSegment(ArticleSegmentKind.MEDIA, mediaUrl = url, mediaType = ArticleMediaType.VIDEO),
            segments[1],
        )
        assertEquals(ArticleSegmentKind.HTML, segments[2].kind)
        assertTrue(segments[2].html.orEmpty().contains("After"))
    }

    /** Multiple nested media elements retain document order. */
    @Test
    fun `extractSegments extracts multiple nested media elements`() {
        val videoUrl = "https://example.com/vid.mp4"
        val audioUrl = "https://example.com/aud.mp3"
        val html = """<div><p>Intro</p><div><video src="$videoUrl"></video></div>""" +
            """<span><audio src="$audioUrl"></audio></span><p>End</p></div>"""
        val segments = HtmlMediaExtractor.extractSegments(html)
        val mediaSegments = segments.filter { it.kind == ArticleSegmentKind.MEDIA }
        assertEquals(2, mediaSegments.size)
        assertEquals(
            ArticleContentSegment(ArticleSegmentKind.MEDIA, mediaUrl = videoUrl, mediaType = ArticleMediaType.VIDEO),
            mediaSegments[0],
        )
        assertEquals(
            ArticleContentSegment(ArticleSegmentKind.MEDIA, mediaUrl = audioUrl, mediaType = ArticleMediaType.AUDIO),
            mediaSegments[1],
        )
        val htmlSegments = segments.filter { it.kind == ArticleSegmentKind.HTML }
        assertTrue(htmlSegments.size >= 2)
        assertTrue(htmlSegments.first().html.orEmpty().contains("Intro"))
        assertTrue(htmlSegments.last().html.orEmpty().contains("End"))
    }

    /** Divider-only fragments between media become native rules. */
    @Test
    fun `extractSegments classifies a divider only fragment between media elements`() {
        val segments = HtmlMediaExtractor.extractSegments(
            """<audio src="$FIRST_AUDIO"></audio>""" + "\r\n<hr>\r\n" +
                """<audio src="$SECOND_AUDIO"></audio>""",
        )
        assertEquals(
            listOf(ArticleSegmentKind.MEDIA, ArticleSegmentKind.HORIZONTAL_RULE, ArticleSegmentKind.MEDIA),
            segments.map { it.kind },
        )
        assertEquals(FIRST_AUDIO, segments[0].mediaUrl)
        assertNull(segments[1].html)
        assertEquals(SECOND_AUDIO, segments[2].mediaUrl)
    }

    /** A divider with prose remains inside the HTML segment. */
    @Test
    fun `extractSegments keeps a divider with text inside the html segment`() {
        val segments = HtmlMediaExtractor.extractSegments(
            """<audio src="$FIRST_AUDIO"></audio><p>א</p><hr><audio src="$SECOND_AUDIO"></audio>""",
        )
        assertEquals(
            listOf(ArticleSegmentKind.MEDIA, ArticleSegmentKind.HTML, ArticleSegmentKind.MEDIA),
            segments.map { it.kind },
        )
        assertTrue(segments[1].html.orEmpty().contains("<hr>"))
        assertTrue(segments[1].html.orEmpty().contains("א"))
    }

    /** An alt-less image still makes a divider fragment renderable HTML. */
    @Test
    fun `extractSegments keeps an image without alt text inside the html segment`() {
        val segments = HtmlMediaExtractor.extractSegments(
            """<audio src="$FIRST_AUDIO"></audio><img src="photo.png"><hr><audio src="$SECOND_AUDIO"></audio>""",
        )
        assertEquals(
            listOf(ArticleSegmentKind.MEDIA, ArticleSegmentKind.HTML, ArticleSegmentKind.MEDIA),
            segments.map { it.kind },
        )
        assertTrue(segments[1].html.orEmpty().contains("""<img src="photo.png">"""))
        assertTrue(segments[1].html.orEmpty().contains("<hr>"))
    }

    /** A nested alt-less image plus divider stays HTML without any media. */
    @Test
    fun `extractSegments keeps a nested alt less image and divider as html even without media`() {
        val segments = HtmlMediaExtractor.extractSegments("""<figure><img src="photo.png"></figure><hr>""")
        assertEquals(1, segments.size)
        assertEquals(ArticleSegmentKind.HTML, segments[0].kind)
        assertTrue(segments[0].html.orEmpty().contains("""<img src="photo.png">"""))
        assertTrue(segments[0].html.orEmpty().contains("<hr>"))
    }

    /** BR-only padding between adjacent media elements is dropped. */
    @Test
    fun `extractSegments drops br only fragments left between media elements`() {
        val segments = HtmlMediaExtractor.extractSegments(
            """א<br><video src="v.mp4"></video><br><audio src="a.mp3"></audio>""",
        )
        assertEquals(
            listOf(ArticleSegmentKind.HTML, ArticleSegmentKind.MEDIA, ArticleSegmentKind.MEDIA),
            segments.map { it.kind },
        )
        assertEquals("א<br>", segments[0].html)
        assertEquals("v.mp4", segments[1].mediaUrl)
        assertEquals("a.mp3", segments[2].mediaUrl)
    }

    /** Iframe embeds never become native media surfaces. */
    @Test
    fun `extractSegments does not promote iframe embeds to media`() {
        val segments = HtmlMediaExtractor.extractSegments(
            """<p>Intro</p><iframe src="https://example.com/embed"></iframe><p>Outro</p>""",
        )
        assertTrue(segments.none { it.kind == ArticleSegmentKind.MEDIA })
    }
}

private const val FIRST_AUDIO = "first.mp3"
private const val SECOND_AUDIO = "second.mp3"
