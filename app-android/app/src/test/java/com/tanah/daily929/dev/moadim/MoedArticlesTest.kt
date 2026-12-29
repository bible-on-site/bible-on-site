package com.tanah.daily929.dev.moadim

import com.tanah.daily929.dev.network.GetStarterOperation
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Pins moed article-id resolution against the starter snapshot and legacy cache compatibility. */
class MoedArticlesTest {
    /** Missing input and missing server links both produce an empty scoped mode rather than inferred content. */
    @Test
    fun doesNotInferArticlesWhenTheServerPublishedNoUnion() {
        val linked = listOf(article(4))

        assertTrue(resolveMoedArticles(occasion(1), snapshot(linked)).isEmpty())
        assertTrue(resolveMoedArticles(null, snapshot(linked)).isEmpty())
        assertTrue(resolveMoedArticles(occasion(1), null).isEmpty())
    }

    /** Cache snapshots written before the additive article fields still deserialize. */
    @Test
    fun legacyCacheWithoutArticleFieldsDeserializes() {
        val decoded = MoadimCache.decode(
            """
            {"Moadim":[{"Id":1,"Slug":"pesach","Name":"פסח","Summary":null,"HebrewMonth":"ניסן",
            "DateLabel":null,"AnnualOrder":1,"Published":true,"Sections":null}]}
            """.trimIndent(),
        )

        assertEquals(emptyList<Int>(), decoded.moadim.single().articleIds())
    }

    private fun snapshot(articles: List<GetStarterOperation.StarterArticle>) = GetStarterOperation.StarterSnapshot(
        revision = null,
        authors = emptyList(),
        articles = articles,
        perekArticlesCounters = emptyList(),
        articleHebrewDateOverrides = emptyList(),
        perekIllustrations = emptyList(),
    )

    private fun article(id: Int) = GetStarterOperation.StarterArticle(
        id = id,
        perekId = 1,
        authorId = 1,
        abstract = null,
        name = "מאמר $id",
        priority = id,
    )
}
