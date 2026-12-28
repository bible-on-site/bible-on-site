package com.tanah.daily929.dev.articles

import com.tanah.daily929.dev.network.ArticleByIdOperation.ArticleDetail
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.GraphQLOperationException
import com.tanah.daily929.dev.network.ReaderArticleCoveringSource
import com.tanah.daily929.dev.shell.calendar.LearningCalendarState
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Regression coverage for article repository. */
class ArticleRepositoryTest {
    private val store = MemoryArticleStore()
    private val cache = ArticleContentCache(store)

    /** Verifies matching valid content is reused and mismatched or corrupt rows are removed. */
    @Test
    fun `matching valid content is reused and mismatched or corrupt rows are removed`() {
        cache.write(detail(), 4)
        assertNull(cache.read(1, null))
        assertEquals(detail(), cache.read(1, 4))
        assertNull(cache.read(1, 5))
        assertTrue(store.rows.isEmpty())
        store.put(1, ArticleContentCache.Row(4, "corrupt"))
        assertNull(cache.read(1, 4))
        assertTrue(store.rows.isEmpty())
    }

    /** Verifies prune removes deleted and changed entries but retains legacy and current entries. */
    @Test
    fun `prune removes deleted and changed entries but retains legacy and current entries`() {
        (1..4).forEach { cache.write(detail(id = it), null) }
        cache.prune(mapOf(1 to null, 2 to 4, 3 to 6))
        assertEquals(setOf(1, 2), store.rows.keys)
    }

    /** Verifies a search landing still prefers fresh content when the server returns it. */
    @Test
    fun `opening offline hits exact revision while a search landing asks the server`() {
        cache.write(detail(), 4)
        var fetched = 0
        val fresh = detail(revision = 5).copy(articleContent = "fresh body")
        val repo = ArticleRepository(cache) {
            fetched++
            fresh
        }
        assertEquals(detail(), repo.open(1, 4, searchLanding = false))
        assertEquals(0, fetched)
        assertEquals(fresh, repo.open(1, 4, searchLanding = true))
        assertEquals(1, fetched)
        assertEquals(detail(), cache.read(1, 4))
    }

    /** Search results can open the full cached article offline, using the same revision checks as browsing. */
    @Test
    fun `offline search landing falls back to cached article content`() {
        cache.write(detail(), 4)
        val repo = ArticleRepository(cache) { throw IOException("offline") }
        assertEquals(detail(), repo.open(1, 4, searchLanding = true))
        assertThrows(IOException::class.java) { repo.open(1, 5, searchLanding = true) }
    }

    /** Server errors and absent detail both fall back to the exact cached article, never another article. */
    @Test
    fun `search landing falls back when GraphQL fails or returns no detail`() {
        cache.write(detail(), 4)
        val serverError = ArticleRepository(cache) { throw GraphQLOperationException.MissingData() }
        val noDetail = ArticleRepository(cache) { null }
        assertEquals(detail(), serverError.open(1, 4, searchLanding = true))
        assertEquals(detail(), noDetail.open(1, 4, searchLanding = true))
        assertNull(noDetail.open(2, 4, searchLanding = true))
    }

    /** Verifies missing revisions and stale responses never enter the cache. */
    @Test
    fun `missing revisions and stale responses never enter the cache`() {
        assertEquals(detail(revision = null), ArticleRepository(cache) { detail(revision = null) }.open(1, 4, false))
        assertEquals(detail(), ArticleRepository(cache) { detail() }.open(1, 5, false))
        assertNull(ArticleRepository(cache) { null }.open(1, null, false))
        assertTrue(store.rows.isEmpty())
    }

    private fun detail(id: Int = 1, revision: Int? = 4) = ArticleDetail(
        id, 1, 1, "lead", "body", "title", 0, revision, null, emptyList(),
    )
}

private class MemoryArticleStore : ArticleContentCache.Store {
    val rows = mutableMapOf<Int, ArticleContentCache.Row>()
    override fun get(id: Int) = rows[id]
    override fun put(id: Int, row: ArticleContentCache.Row) { rows[id] = row }
    override fun delete(id: Int) { rows.remove(id) }
    override fun revisions() = rows.mapValues { it.value.revision }
}

/** Covers the selection and presentation order of article headers. */
class ArticleListPolicyTest {
    private val snapshot = GetStarterOperation.StarterSnapshot(
        "revision", emptyList(),
        listOf(row(1, 4, "ב"), row(2, 4, "א"), row(3, 7, "ג"), row(4, 4, "ה", priority = 0)),
        emptyList(), listOf(GetStarterOperation.ArticleHebrewDateOverride(3, 13, 2)), emptyList(),
    )

    /** Verifies perek and author scopes sort by priority then name. */
    @Test
    fun `perek and author scopes sort by priority then name`() {
        assertEquals(listOf(4, 2, 1), ArticleListPolicy.rows(snapshot, 4, null).map { it.id })
        assertEquals(listOf(2), ArticleListPolicy.rows(snapshot, null, 2).map { it.id })
        assertEquals(setOf(4, 7), ArticleListPolicy.grouped(ArticleListPolicy.rows(snapshot, null, null)).keys)
        assertTrue(ArticleListPolicy.rows(snapshot, 8, null).isEmpty())
    }

    /** Verifies date assignment supersedes only the scheduled perek list. */
    @Test
    fun `date assignment supersedes only the scheduled perek list`() {
        val dates = listOf(ArticleListPolicy.LearningDate(13, 2, 4))
        assertEquals(listOf(3), ArticleListPolicy.rows(snapshot, 4, null, dates).map { it.id })
        assertEquals(listOf(1), ArticleListPolicy.rows(snapshot, 4, 1, dates).map { it.id })
    }

    /** A calendar date assigns its override to the opened perek, not to the current day's perek. */
    @Test
    fun `reader article policy uses the selected calendar date only for its perek`() {
        val calendar = LearningCalendarState()
        val today = ArticleListPolicy.LearningDate(13, 3, 7)
        calendar.openDay(13, 2, 4) { perek ->
            val dates = calendar.learningDates(today, perek)
            assertEquals(listOf(3), ArticleListPolicy.rows(snapshot, perek, null, dates).map { it.id })
        }
        assertEquals(emptyList<Int>(), ArticleListPolicy.rows(snapshot, 8, null, calendar.learningDates(today, 8))
            .map { it.id })
    }

    /** Keeps verified cross-perek recommendations separate without duplicating a date assignment. */
    @Test
    fun `perek groups keep only distinct verified recommendations`() {
        val covering = listOf(ReaderArticleCoveringSource(4, 1))
        val withCoverage = snapshot.copy(articles = snapshot.articles + listOf(
            row(5, 9, "ד").copy(coverageVerified = true, coveringSources = covering),
            row(6, 9, "ו").copy(coveringSources = covering),
        ))
        val dates = listOf(ArticleListPolicy.LearningDate(13, 2, 4))
        val groups = ArticleListPolicy.groups(withCoverage, 4, null, dates)
        assertEquals(listOf(false, true), groups.map { it.further })
        assertEquals(listOf(listOf(3), listOf(5)), groups.map { group -> group.articles.map { it.id } })
    }

    private fun row(id: Int, perek: Int, name: String, priority: Int = 1) =
        GetStarterOperation.StarterArticle(id, perek, id, null, name, priority)
}
