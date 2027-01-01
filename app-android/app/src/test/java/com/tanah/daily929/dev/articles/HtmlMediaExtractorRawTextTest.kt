package com.tanah.daily929.dev.articles

import org.junit.Assert.assertEquals
import org.junit.Test

/** Host coverage of raw script/style text while scanning media elements. */
class HtmlMediaExtractorRawTextTest {
    /** Markup inside a script string is inert and cannot hide the real media element after the script. */
    @Test
    fun `extractSegments ignores media markup inside a script string`() {
        val segments = HtmlMediaExtractor.extractSegments(
            """<script>const markup = '<script><video src="fake.mp4">';</script>""" +
                """<video src="real.mp4"></video>""",
        )

        assertEquals(
            listOf(
                ArticleContentSegment(
                    ArticleSegmentKind.MEDIA,
                    mediaUrl = "real.mp4",
                    mediaType = ArticleMediaType.VIDEO,
                ),
            ),
            segments.filter { it.kind == ArticleSegmentKind.MEDIA },
        )
    }
}
