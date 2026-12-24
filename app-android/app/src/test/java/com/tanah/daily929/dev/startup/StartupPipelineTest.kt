package com.tanah.daily929.dev.startup

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

private const val CATALOG_READ = "catalog"
private const val SNAPSHOT_READ = "snapshot"
private const val CATALOG_LANE = "catalog-lane"
private const val SNAPSHOT_LANE = "snapshot-lane"

/** A scripted lane — queued work the test drains in controlled order. */
private class ScriptedLane : StartupPipeline.Lane {
    val queue = ArrayDeque<() -> Unit>()

    override fun execute(work: () -> Unit) {
        queue.addLast(work)
    }

    fun drainOne() {
        queue.removeFirstOrNull()?.invoke()
    }

    fun drainAll() {
        while (queue.isNotEmpty()) {
            drainOne()
        }
    }
}

/** The cold-start orchestration contract — overlap, gating, degradation. */
class StartupPipelineTest {

    /** Catalog reads start before snapshot reads. */
    @Test
    fun `catalog reads start before snapshot reads`() {
        val submissions = mutableListOf<String>()
        val catalogLane = ScriptedLane()
        val snapshotLane = ScriptedLane()
        val pipeline = StartupPipeline(
            StartupPipeline.Lane { work -> submissions.add(CATALOG_LANE); catalogLane.execute(work) },
            StartupPipeline.Lane { work -> submissions.add(SNAPSHOT_LANE); snapshotLane.execute(work) },
        )
        val order = mutableListOf<String>()
        pipeline.start(
            catalogReads = listOf(read(CATALOG_READ, order)),
            snapshotReads = listOf(read(SNAPSHOT_READ, order)),
            completionEdge = immediateLane(),
        ) { _, _ -> }
        assertEquals(
            "the catalog lane submits first — it is pure local work and overlaps everything",
            listOf(CATALOG_LANE, SNAPSHOT_LANE),
            submissions,
        )
    }

    /** Completion fires exactly once when all local reads finish. */
    @Test
    fun `completion fires exactly once when all local reads finish`() {
        val catalogLane = ScriptedLane()
        val snapshotLane = ScriptedLane()
        val pipeline = StartupPipeline(catalogLane, snapshotLane)
        var completions = 0
        val order = mutableListOf<String>()
        pipeline.start(
            catalogReads = listOf(read(CATALOG_READ, order)),
            snapshotReads = listOf(read("starter", order), read("moadim", order)),
            completionEdge = immediateLane(),
        ) { _, _ -> completions++ }
        catalogLane.drainAll()
        assertEquals("completion waits for the snapshot reads too", 0, completions)
        snapshotLane.drainAll()
        assertEquals(1, completions)
    }

    /** A failing read degrades its stage and startup still completes. */
    @Test
    fun `a failing read degrades its stage and startup still completes`() {
        val catalogLane = ScriptedLane()
        val snapshotLane = ScriptedLane()
        val pipeline = StartupPipeline(catalogLane, snapshotLane)
        var catalogOutcome: List<StartupPipeline.ReadOutcome<String>>? = null
        pipeline.start(
            catalogReads = listOf(
                StartupPipeline.LocalRead<String>(CATALOG_READ) { throw IOException("disk gone") },
            ),
            snapshotReads = listOf(read(SNAPSHOT_READ, mutableListOf())),
            completionEdge = immediateLane(),
        ) { catalog, _ -> catalogOutcome = catalog }
        catalogLane.drainAll()
        snapshotLane.drainAll()
        val outcome = catalogOutcome?.firstOrNull()
        assertTrue(outcome is StartupPipeline.ReadOutcome.Degraded)
        assertEquals("IOException", (outcome as StartupPipeline.ReadOutcome.Degraded).failureType)
    }

    /** Read values arrive typed through the ready outcome. */
    @Test
    fun `read values arrive typed through the ready outcome`() {
        val catalogLane = ScriptedLane()
        val snapshotLane = ScriptedLane()
        val pipeline = StartupPipeline(catalogLane, snapshotLane)
        var values: List<StartupPipeline.ReadOutcome<String>>? = null
        pipeline.start(
            catalogReads = listOf(StartupPipeline.LocalRead(CATALOG_READ) { "loaded" }),
            snapshotReads = emptyList<StartupPipeline.LocalRead<String>>(),
            completionEdge = immediateLane(),
        ) { catalog, _ -> values = catalog }
        catalogLane.drainAll()
        assertEquals("loaded", (values?.first() as? StartupPipeline.ReadOutcome.Ready)?.value)
    }

    private fun read(name: String, order: MutableList<String>): StartupPipeline.LocalRead<String> =
        StartupPipeline.LocalRead(name) {
            order.add(name)
            name
        }

    private fun immediateLane() = StartupPipeline.Lane { work -> work() }
}

