package com.tanah.daily929.dev.startup

import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.ReaderAuthor
import java.io.IOException
import java.util.concurrent.Executor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test

/** Regression coverage for starter snapshot repository. */
class StarterSnapshotRepositoryTest {
    private val cached = StarterSnapshotCache.StarterSnapshot(listOf(1), snapshot("old"), currentGeneration = true)
    private val background = ArrayDeque<Runnable>()
    private val executor = Executor { background.add(it) }
    private val refreshEvents = listOf("persist", "prune")

    /** Verifies unchanged current generation skips full fetch. */
    @Test
    fun `unchanged current generation skips full fetch`() {
        val repository = StarterSnapshotRepository(executor, { "old" }, { error("Unexpected fetch") }, {}, {})
        var result: StarterSnapshotCache.StarterSnapshot? = null
        repository.refresh(cached) { result = it }
        assertNull(result)
        background.removeFirst().run()
        assertSame(cached, result)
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

    private fun snapshot(revision: String) = GetStarterOperation.StarterSnapshot(
        revision,
        listOf(ReaderAuthor(AUTHOR_ID, articlesCount = 1, details = AUTHOR_DETAILS, name = AUTHOR_NAME)),
        emptyList(),
        listOf(1),
        emptyList(),
        emptyList(),
    )

    private companion object {
        private const val AUTHOR_ID = 7
        private const val AUTHOR_NAME = "רבי מאיר"
        private const val AUTHOR_DETAILS = "ביוגרפיה"
    }
}
