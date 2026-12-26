package com.tanah.daily929.dev.startup

import com.tanah.daily929.dev.network.GetStarterOperation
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
            { events.add("persist") }, { events.add("prune") },
        )
        repository.refresh(cached) { events.add(checkNotNull(it?.content?.revision)) }
        repository.refresh(cached) { events.add("second") }
        assertEquals(1, background.size)
        background.removeFirst().run()
        assertEquals(listOf("persist", "prune", "new", "second"), events)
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

    private fun snapshot(revision: String) = GetStarterOperation.StarterSnapshot(
        revision, emptyList(), emptyList(), listOf(1), emptyList(), emptyList(),
    )
}
