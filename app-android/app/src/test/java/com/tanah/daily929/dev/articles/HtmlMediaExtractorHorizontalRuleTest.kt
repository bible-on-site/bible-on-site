package com.tanah.daily929.dev.articles

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Host coverage of generated text in divider-only classification. */
class HtmlMediaExtractorHorizontalRuleTest {
    /** A list item marker keeps a divider fragment inside HTML even without authored prose. */
    @Test
    fun `extractSegments keeps a divider with a generated list marker inside the html segment`() {
        val segments = HtmlMediaExtractor.extractSegments(
            """<audio src="first.mp3"></audio><ul><li></li></ul><hr><audio src="second.mp3"></audio>""",
        )

        assertEquals(
            listOf(ArticleSegmentKind.MEDIA, ArticleSegmentKind.HTML, ArticleSegmentKind.MEDIA),
            segments.map { it.kind },
        )
        assertTrue(segments[1].html.orEmpty().contains("<hr>"))
    }
}
