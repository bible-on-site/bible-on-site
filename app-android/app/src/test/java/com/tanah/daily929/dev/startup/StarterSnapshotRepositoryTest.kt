package com.tanah.daily929.dev.startup

import com.tanah.daily929.dev.articles.ArticleContentCache
import com.tanah.daily929.dev.content.AtomicFileRename
import com.tanah.daily929.dev.content.JavaAtomicFileRename
import com.tanah.daily929.dev.network.ArticleByIdOperation.ArticleDetail
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.ReaderAuthor
import java.io.IOException
import java.util.concurrent.Executor
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

/** Regression coverage for starter snapshot repository. */
class StarterSnapshotRepositoryTest {
    private val cached = StarterSnapshotCache.StarterSnapshot(listOf(1), snapshot("old"), currentGeneration = true)
    private val background = ArrayDeque<Runnable>()
    private val executor = Executor { background.add(it) }
    private val refreshEvents = listOf(EVENT_PERSIST, EVENT_PRUNE)

    /** Verifies an unchanged current generation skips the payload, cache rewrite, and body cleanup. */
    @Test
    fun `unchanged current generation skips full fetch without rewriting or pruning`() {
        var probes = 0
        val repository = StarterSnapshotRepository(
            executor,
            { probes++; "old" },
            { error("Unexpected full fetch") },
            { error("Unexpected cache rewrite") },
            { error("Unexpected article cleanup") },
        )
        var result: StarterSnapshotCache.StarterSnapshot? = null
        repository.refresh(cached) { result = it }
        assertNull(result)
        background.removeFirst().run()
        assertSame(cached, result)
        assertEquals(1, probes)
    }

    /** Verifies a legacy-generation cache still probes first, then replaces itself with the current shape. */
    @Test
    fun `legacy generation probes revision before refreshing to the current shape`() {
        val events = mutableListOf<String>()
        val legacy = cached.copy(currentGeneration = false)
        val repository = StarterSnapshotRepository(
            executor,
            { events.add(EVENT_PROBE); "old" },
            { events.add(EVENT_FETCH); snapshot("new") },
            { events.add(refreshEvents[0]) },
            { events.add(refreshEvents[1]) },
        )
        repository.refresh(legacy) { events.add(EVENT_PUBLISH) }
        background.removeFirst().run()
        assertEquals(listOf(EVENT_PROBE, EVENT_FETCH, refreshEvents[0], refreshEvents[1], EVENT_PUBLISH), events)
    }

    /** Verifies failed probe refreshes once and persists before notifying every caller. */
    @Test
    fun `failed probe refreshes once and persists before notifying every caller`() {
        val events = mutableListOf<String>()
        val repository = StarterSnapshotRepository(
            executor, { throw IOException("offline probe") }, { snapshot("new") },
            { events.add(refreshEvents[0]) }, { events.add(refreshEvents[1]) },
        )
        var refreshed: StarterSnapshotCache.StarterSnapshot? = null
        repository.refresh(cached) {
            refreshed = it
            events.add(checkNotNull(it?.content?.revision))
        }
        repository.refresh(cached) { events.add("second") }
        assertEquals(1, background.size)
        background.removeFirst().run()
        assertEquals(refreshEvents + listOf("new", "second"), events)
        assertEquals(AUTHOR_NAME, refreshed?.authors?.single()?.name)
        assertEquals(AUTHOR_DETAILS, refreshed?.authors?.single()?.details)
    }

    /** Verifies failed fetch publishes no replacement. */
    @Test
    fun `failed fetch publishes no replacement`() {
        val repository = StarterSnapshotRepository(
            executor, { null }, { throw IOException("offline") }, { error("Unexpected persist") }, {},
        )
        repository.refresh(null) { assertNull(it) }
        background.removeFirst().run()
    }

    /** The cached counter remains visible if startup refresh cannot reach the network. */
    @Test
    fun `offline refresh leaves the persisted startup count available`() {
        val persisted = checkNotNull(
            StarterSnapshotCache.parse("""{"starter":{"perekArticlesCounters":[4]}}"""),
        )
        val repository = StarterSnapshotRepository(
            executor, { throw IOException("offline revision probe") }, { throw IOException("offline starter fetch") },
            { error("Unexpected persist") }, { error("Unexpected refresh") },
        )
        var visible = persisted
        repository.refresh(persisted) { replacement -> visible = replacement ?: visible }
        background.removeFirst().run()
        assertEquals(4, visible.articleCount(1))
    }

    /** Ensures the next foreground refresh can prune stale revisions after an offline refresh. */
    @Test
    fun `retry after offline refresh publishes changed revision after pruning`() {
        val events = mutableListOf<String>()
        var online = false
        fun getRevision() = if (online) "new" else throw IOException("offline")
        val repository = StarterSnapshotRepository(
            executor, ::getRevision, { snapshot(getRevision()) },
            { events.add(refreshEvents[0]) }, { events.add(refreshEvents[1]) },
        )
        repository.refresh(cached) { assertNull(it) }
        background.removeFirst().run()
        assertEquals(emptyList<String>(), events)

        online = true
        repository.refresh(cached) { events.add(checkNotNull(it?.content?.revision)) }
        assertEquals(emptyList<String>(), events)
        background.removeFirst().run()
        assertEquals(refreshEvents + "new", events)
    }

    /** Verifies changed snapshots persist atomically, prune stale article bodies, and only then publish. */
    @Test
    fun `changed revision atomically persists then prunes stale article bodies before publishing`() {
        val articleRows = MemoryArticleStore()
        val articleCache = ArticleContentCache(articleRows)
        val writeBody = { id: Int ->
            articleCache.write(
                ArticleDetail(id, 1, AUTHOR_ID, null, "body", "title", 0, BODY_REVISION, null, emptyList()),
                BODY_REVISION,
            )
        }
        (1..4).forEach(writeBody)
        val replacement = snapshot("new").copy(
            articles = listOf(
                starterArticle(1, revision = 6),
                starterArticle(2, revision = BODY_REVISION),
                starterArticle(4, revision = null),
            ),
        )
        val events = mutableListOf<String>()
        val repository = StarterSnapshotRepository(
            executor,
            { events.add(EVENT_PROBE); "new" },
            { events.add(EVENT_FETCH); replacement },
            {
                StarterSnapshotRepository.persist(folder.root, it, JavaAtomicFileRename)
                events.add(refreshEvents[0])
            },
            { snapshot ->
                articleCache.prune(snapshot.articles.associate { article -> article.id to article.revision })
                events.add(refreshEvents[1])
            },
        )
        var published: StarterSnapshotCache.StarterSnapshot? = null
        repository.refresh(cached) {
            published = it
            events.add(EVENT_PUBLISH)
        }
        assertTrue("refresh work escaped the scripted background lane", events.isEmpty())

        background.removeFirst().run()

        assertEquals(listOf(EVENT_PROBE, EVENT_FETCH, refreshEvents[0], refreshEvents[1], EVENT_PUBLISH), events)
        assertSame(replacement, published?.content)
        assertEquals(setOf(2, 4), articleRows.rows.keys)
        val cacheFile = folder.root.resolve(StarterSnapshotCache.CACHE_FILE_NAME)
        val persisted = StarterSnapshotCache.parse(cacheFile.readText())
        assertEquals(replacement.revision, persisted?.content?.revision)
        assertTrue(persisted?.currentGeneration == true)
        assertEquals(listOf(cacheFile), folder.root.listFiles()?.toList())
    }

    @get:Rule
    val folder = TemporaryFolder()

    private fun snapshot(revision: String) = GetStarterOperation.StarterSnapshot(
        revision,
        listOf(ReaderAuthor(AUTHOR_ID, articlesCount = 1, details = AUTHOR_DETAILS, name = AUTHOR_NAME)),
        emptyList(),
        listOf(1),
        emptyList(),
        emptyList(),
    )

    private fun starterArticle(id: Int, revision: Int?) = GetStarterOperation.StarterArticle(
        id, 1, AUTHOR_ID, null, "article$id", 0, revision,
    )

    private companion object {
        private const val AUTHOR_ID = 7
        private const val AUTHOR_NAME = "רבי מאיר"
        private const val AUTHOR_DETAILS = "ביוגרפיה"
        private const val BODY_REVISION = 4
        private const val EVENT_PROBE = "probe"
        private const val EVENT_FETCH = "fetch"
        private const val EVENT_PERSIST = "persist"
        private const val EVENT_PRUNE = "prune"
        private const val EVENT_PUBLISH = "publish"
    }
}

/** Regression coverage for durable starter-cache publication. */
class StarterSnapshotCachePersistenceTest {
    @get:Rule
    val folder = TemporaryFolder()

    /** Verifies the replacement published to readers was complete before the atomic rename began. */
    @Test
    fun `persist publishes a complete replacement atomically`() {
        val target = folder.root.resolve(StarterSnapshotCache.CACHE_FILE_NAME)
        StarterSnapshotRepository.persist(folder.root, snapshot(OLD_REVISION), JavaAtomicFileRename)
        var sourceCompleteAtRename = false
        var replacedExisting = false
        val recordingRename = AtomicFileRename { source, destination ->
            sourceCompleteAtRename = StarterSnapshotCache.parse(source.readText())?.content?.revision == NEW_REVISION
            replacedExisting = destination.isFile
            JavaAtomicFileRename.rename(source, destination)
        }

        StarterSnapshotRepository.persist(folder.root, snapshot(NEW_REVISION), recordingRename)

        assertTrue(sourceCompleteAtRename)
        assertTrue(replacedExisting)
        val persisted = StarterSnapshotCache.parse(target.readText())
        assertEquals(NEW_REVISION, persisted?.content?.revision)
        assertTrue(persisted?.currentGeneration == true)
        assertEquals(listOf(target), folder.root.listFiles()?.toList())
    }

    /** Verifies a failed publication leaves the previous complete cache as the only file. */
    @Test
    fun `failed atomic replacement retains the last good starter cache`() {
        val target = folder.root.resolve(StarterSnapshotCache.CACHE_FILE_NAME)
        StarterSnapshotRepository.persist(folder.root, snapshot(OLD_REVISION), JavaAtomicFileRename)
        val lastGood = target.readBytes()

        assertThrows(IOException::class.java) {
            StarterSnapshotRepository.persist(folder.root, snapshot(NEW_REVISION)) { _, _ ->
                throw IOException("write failed")
            }
        }

        assertArrayEquals(lastGood, target.readBytes())
        assertEquals(OLD_REVISION, StarterSnapshotCache.parse(target.readText())?.content?.revision)
        assertEquals(listOf(target), folder.root.listFiles()?.toList())
    }

    private fun snapshot(revision: String) = GetStarterOperation.StarterSnapshot(
        revision,
        emptyList(),
        emptyList(),
        listOf(1),
        emptyList(),
        emptyList(),
    )

    private companion object {
        private const val OLD_REVISION = "old"
        private const val NEW_REVISION = "new"
    }
}

private class MemoryArticleStore : ArticleContentCache.Store {
    val rows = mutableMapOf<Int, ArticleContentCache.Row>()
    override fun get(id: Int) = rows[id]
    override fun put(id: Int, row: ArticleContentCache.Row) { rows[id] = row }
    override fun delete(id: Int) { rows.remove(id) }
    override fun revisions() = rows.mapValues { it.value.revision }
}
