package com.tanah.daily929.dev.moadim

import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.recitation.DivisionPerekSlice
import org.junit.Assert.assertEquals
import org.junit.Test

/** Section identity, ordering and repeated-range playback slices of moed units. */
class MoedRecitationTest {
    /** Whole-unit playback flattens sections and ranges in position order without deduplicating repeats. */
    @Test
    fun `unit playback preserves section and range order including repeated readings`() {
        val moed = moed()

        assertEquals(
            listOf(
                DivisionPerekSlice(perekId = 1, endPasuk = 3),
                DivisionPerekSlice(perekId = 1, startPasuk = 4, endPasuk = 5),
                DivisionPerekSlice(perekId = 8, startPasuk = 2, endPasuk = 3),
            ),
            MoedRecitation.playbackSlices(moed),
        )
    }

    /** A section key is stable and its playback includes only that section's ordered ranges. */
    @Test
    fun `section playback uses the contractual key and section-local order`() {
        val moed = moed()
        val second = checkNotNull(moed.sections).first { it.id == 7 }

        assertEquals("moed:12", MoedRecitation.playbackKey(moed))
        assertEquals("moed:12:s7", MoedRecitation.sectionPlaybackKey(moed, 7))
        assertEquals(
            listOf(DivisionPerekSlice(perekId = 8, startPasuk = 2, endPasuk = 3)),
            MoedRecitation.playbackSlices(second),
        )
    }

    /** The article ids the reader shows are the server-resolved union, defensively deduplicated in order. */
    @Test
    fun `article ids preserve server order while deduplicating repeats`() {
        val moed = moed().copy(
            articles = listOf(MoedArticleRef(9), MoedArticleRef(4), MoedArticleRef(9), MoedArticleRef(7)),
        )

        assertEquals(listOf(9, 4, 7), moed.articleIds())
    }

    /** Article mode follows the server union order and omits only headers missing from the starter snapshot. */
    @Test
    fun `article mode resolves snapshot headers in server union order`() {
        val moed = moed().copy(articles = listOf(MoedArticleRef(9), MoedArticleRef(4), MoedArticleRef(7)))
        val snapshot = GetStarterOperation.StarterSnapshot(
            revision = null,
            authors = emptyList(),
            articles = listOf(article(7), article(9), article(4)),
            perekArticlesCounters = emptyList(),
            articleHebrewDateOverrides = emptyList(),
            perekIllustrations = emptyList(),
        )

        assertEquals(listOf(9, 4, 7), resolveMoedArticles(moed, snapshot).map { it.id })
        assertEquals(
            listOf(9, 7),
            resolveMoedArticles(
                moed,
                snapshot.copy(articles = snapshot.articles.filter { it.id != 4 }),
            ).map { it.id },
        )
    }

    private fun article(id: Int) = GetStarterOperation.StarterArticle(
        id = id,
        perekId = 1,
        authorId = 1,
        abstract = null,
        name = "מאמר $id",
        priority = 0,
    )

    private fun moed() = Moed(
        id = 12,
        slug = "test",
        name = "בדיקה",
        annualOrder = 1,
        published = true,
        sections = listOf(
            MoedSection(
                id = 7,
                label = "שני",
                position = 2,
                ranges = listOf(MoedRange(3, 1, 8, 2, 8, 3)),
            ),
            MoedSection(
                id = 5,
                label = "ראשון",
                position = 1,
                ranges = listOf(
                    MoedRange(2, 2, 1, 4, 1, 5),
                    MoedRange(1, 1, 1, 1, 1, 3),
                    MoedRange(4, 3, 0, 1, 0, 1),
                ),
            ),
        ),
    )
}
