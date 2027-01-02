package com.tanah.daily929.dev.articles

import androidx.compose.runtime.saveable.SaverScope
import com.tanah.daily929.dev.articles.ui.ArticleDetailScrollPositions
import com.tanah.daily929.dev.articles.ui.ArticleSearchMatch
import com.tanah.daily929.dev.articles.ui.articleReadingProgress
import com.tanah.daily929.dev.articles.ui.articleReadingTimeLabel
import com.tanah.daily929.dev.articles.ui.articleSearchMatch
import com.tanah.daily929.dev.articles.ui.articleSegmentSearchMatch
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.ReaderReadingMetric
import com.tanah.daily929.dev.reader.progress.ReadingProgressUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Covers the display values shared by the starter-backed and rendered article surfaces. */
class ArticleReadingPresentationTest {
    /** A pointed display phrase retains its original glyphs at the excerpt's occurrence. */
    @Test
    fun `the excerpt targets a later occurrence and projects its highlighted raw range`() {
        val rendered = "$GREETING_QUERY\nפסקה נבחרת שָׁלוֹם עוֹלָם!"
        val phrase = "שָׁלוֹם עוֹלָם"
        val match = requireNotNull(articleSearchMatch(rendered, SELECTED_EXCERPT, GREETING_QUERY))
        assertEquals(rendered.indexOf(phrase), match.start)
        assertEquals(phrase, rendered.substring(match.start, match.endExclusive))
    }

    /** Semantic and stale excerpts exercise the anchor-only and fallback branches. */
    @Test
    fun `an excerpt without query words scrolls without highlighting and a stale excerpt falls back`() {
        val rendered = "$GREETING_QUERY\nפסקה נבחרת"
        assertEquals(ArticleSearchMatch(10, 10), articleSearchMatch(rendered, "פסקה נבחרת", "בראשית"))
        assertEquals(ArticleSearchMatch(0, 9), articleSearchMatch(rendered, "קטע שהוסר", GREETING_QUERY))
        assertNull(articleSearchMatch(rendered, "קטע שהוסר", "בראשית"))
        assertNull(articleSearchMatch("", null, null))
    }

    /** A media-split article still projects the excerpt hit onto its owning text segment. */
    @Test
    fun `segmented search targets the owning text segment and projects its raw range`() {
        val first = GREETING_QUERY
        val second = "פסקה נבחרת שָׁלוֹם עוֹלָם!"
        val phrase = "שָׁלוֹם עוֹלָם"
        val match = requireNotNull(
            articleSegmentSearchMatch(listOf(first, second), SELECTED_EXCERPT, GREETING_QUERY),
        )
        assertEquals(1, match.segment)
        assertEquals(phrase, second.substring(match.start, match.endExclusive))
    }

    /** Detail body positions restore by article instead of leaking one article's offset into another. */
    @Test
    fun `article detail scroll positions restore per article`() {
        val positions = ArticleDetailScrollPositions()
        positions.update(articleId = 10, scrollY = 240)
        positions.update(articleId = 20, scrollY = 480)

        val saver = ArticleDetailScrollPositions.saver
        val saved = requireNotNull(with(saver) { (SaverScope { true }).save(positions) })
        val restored = requireNotNull(saver.restore(saved))

        assertEquals(240, restored.scrollY(10))
        assertEquals(480, restored.scrollY(20))
        assertEquals(0, restored.scrollY(30))
    }

    /** The badge reads persisted time rather than estimating an unseen body. */
    @Test
    fun `starter metrics display offline but verified empty and unknown metrics have no badge`() {
        val metric = ReaderReadingMetric(300, 120, 150, 1, "starter")
        val article = GetStarterOperation.StarterArticle(1, 1, 1, null, "מאמר", 0, readingMetric = metric)
        assertEquals("זמן קריאה משוער: 2 דקות", articleReadingTimeLabel(article.readingMetric))
        val empty = article.copy(readingMetric = metric.copy(wordCount = 0, estimatedSeconds = 0))
        assertNull(articleReadingTimeLabel(empty.readingMetric))
        assertNull(articleReadingTimeLabel(article.copy(readingMetric = null).readingMetric))
    }

    /** Progress uses word counts and the counted-prose viewport boundary. */
    @Test
    fun `word weighting stays below full until the bottom of counted prose comes into view`() {
        val units = listOf(ReadingProgressUnit("0", 20, 20), ReadingProgressUnit("1", 80, 100))
        val bottoms = listOf(100, 200)
        assertEquals(0.2f, articleReadingProgress(units, 100, bottoms, 100, 150), 0f)
        assertEquals(0.6f, articleReadingProgress(units, 100, bottoms, 150, 199), 0f)
        assertEquals(1f, articleReadingProgress(units, 100, bottoms, 150, 200), 0f)
        assertEquals(0f, articleReadingProgress(units, null, bottoms, 150, 200), 0f)
        assertEquals(0f, articleReadingProgress(emptyList(), 100, emptyList(), 0, 200), 0f)
    }
}

private const val GREETING_QUERY = "שלום עולם"
private const val SELECTED_EXCERPT = "פסקה נבחרת שלום עולם"
