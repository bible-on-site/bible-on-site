package com.tanah.daily929.dev.startup

import com.tanah.daily929.dev.diagnostics.DiagnosticLogger

/**
 * The cold-start orchestration contract as a lane-based state machine,
 * mirroring the reference bootstrap:
 *
 * - the perek catalog load is pure local work (packaged-database refresh plus
 *   SQLite reads) and starts first so it overlaps everything else;
 * - the remaining local snapshot reads (preferences, offline caches) run on a
 *   parallel lane — neither lane waits for the other;
 * - startup completes when every local read has finished, successfully or
 *   degraded — first readable navigation never waits for the network, and a
 *   failure in any stage degrades that stage instead of failing startup.
 *
 * Lanes are injected edges: the runtime shell binds real threads, host tests
 * bind scripted ones, so the ordering and degradation contracts are pinned
 * deterministically. Completion accounting is synchronized because the two
 * lanes genuinely race on device.
 */
class StartupPipeline(
    private val catalogLane: Lane,
    private val snapshotLane: Lane,
    private val diagnosticLogger: DiagnosticLogger = DiagnosticLogger.NO_OP,
) {
    /** An asynchronous execution lane — the unit of overlap in the bootstrap. */
    fun interface Lane {
        /** Schedules [work] to run exactly once, off the caller's thread. */
        fun execute(work: () -> Unit)
    }

    /** One named unit of blocking local work whose failure degrades rather than propagates. */
    class LocalRead<T>(
        /** Stable low-cardinality stage identity used in diagnostics. */
        val name: String,
        /** The blocking read itself. */
        val blockingRead: () -> T,
    )

    /** The outcome of one local read — a degraded stage carries no value. */
    sealed interface ReadOutcome<out T> {
        /** The read produced its value. */
        data class Ready<T>(
            /** The read value. */
            val value: T,
        ) : ReadOutcome<T>

        /** The read failed and degraded — startup proceeds offline. */
        data class Degraded(
            /** The exception type without its message, matching the diagnostics contract. */
            val failureType: String,
        ) : ReadOutcome<Nothing>
    }

    /**
     * Runs the bootstrap: the catalog lane starts its reads first, the snapshot
     * lane starts its reads immediately after — structurally overlapping —
     * and [onComplete] fires exactly once when every local read on both lanes
     * has finished. Completion is posted through [completionEdge] so the shell
     * controls which thread navigation happens on.
     */
    fun <C, S> start(
        catalogReads: List<LocalRead<C>>,
        snapshotReads: List<LocalRead<S>>,
        completionEdge: Lane,
        onComplete: (List<ReadOutcome<C>>, List<ReadOutcome<S>>) -> Unit,
    ) {
        val total = catalogReads.size + snapshotReads.size
        val lock = Any()
        val catalogOutcomes = arrayOfNulls<ReadOutcome<C>>(catalogReads.size)
        val snapshotOutcomes = arrayOfNulls<ReadOutcome<S>>(snapshotReads.size)
        var finished = 0
        var completed = false

        fun finishOne() {
            val shouldComplete: Boolean
            synchronized(lock) {
                finished++
                shouldComplete = finished == total && !completed
                if (shouldComplete) {
                    completed = true
                }
            }
            if (shouldComplete) {
                val catalogResult: List<ReadOutcome<C>>
                val snapshotResult: List<ReadOutcome<S>>
                synchronized(lock) {
                    catalogResult = catalogOutcomes.map { it ?: ReadOutcome.Degraded(READ_NEVER_STARTED) }
                    snapshotResult = snapshotOutcomes.map { it ?: ReadOutcome.Degraded(READ_NEVER_STARTED) }
                }
                completionEdge.execute {
                    onComplete(catalogResult, snapshotResult)
                }
            }
        }

        catalogReads.forEachIndexed { index, read ->
            catalogLane.execute {
                catalogOutcomes[index] = runRead(read)
                finishOne()
            }
        }
        snapshotReads.forEachIndexed { index, read ->
            snapshotLane.execute {
                snapshotOutcomes[index] = runRead(read)
                finishOne()
            }
        }
    }

    /**
     * The deliberate degradation boundary of the reference bootstrap: a failing
     * stage is logged by exception type — never its message — and the app
     * proceeds offline. Catching broadly is the contract here, not a shortcut:
     * startup can never be a dead end.
     */
    @Suppress("TooGenericExceptionCaught")
    private fun <T> runRead(read: LocalRead<T>): ReadOutcome<T> = try {
        ReadOutcome.Ready(read.blockingRead())
    } catch (ex: Exception) {
        diagnosticLogger.log(
            com.tanah.daily929.dev.diagnostics.DiagnosticEvent.forException(
                severity = com.tanah.daily929.dev.diagnostics.DiagnosticSeverity.WARNING,
                component = "startup",
                action = "local-read",
                detail = read.name,
                exception = ex,
            ),
        )
        ReadOutcome.Degraded(ex.javaClass.simpleName)
    }

    private companion object {
        private const val READ_NEVER_STARTED = "ReadNeverStarted"
    }
}
