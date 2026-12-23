package com.tanah.daily929.dev.debugshell

import java.util.concurrent.AbstractExecutorService
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Host coverage for the debug shell's background-probe execution seam. */
class DebugShellProbeRunnerTest {
    /** Verifies probes execute in request order and their results render only through the main poster. */
    @Test
    fun runnerExecutesOrderedProbesBeforePostingOrderedResults() {
        val executor = ImmediateExecutorService()
        val postedActions = mutableListOf<() -> Unit>()
        val probedKinds = mutableListOf<DebugShellProbeKind>()
        val reportedResults = mutableListOf<DebugShellProbeResult>()
        val runner = DebugShellProbeRunner(
            executor = executor,
            mainPoster = { action -> postedActions += action },
            runProbe = { kind ->
                probedKinds += kind
                DebugShellProbeResult(kind, DebugShellProbeStatus.SUCCESS, "probe ${kind.logLabel}")
            },
            reportProbeResult = { result -> reportedResults += result },
        )
        val kinds = listOf(DebugShellProbeKind.SIGNED_API, DebugShellProbeKind.BUNDLED_SQLITE)

        runner.dispatch(kinds)

        assertEquals(kinds, probedKinds)
        assertTrue(reportedResults.isEmpty())
        assertEquals(1, postedActions.size)

        postedActions.single().invoke()

        assertEquals(kinds, reportedResults.map { result -> result.kind })
    }

    /** Verifies empty batches and post-shutdown dispatch never reach the executor. */
    @Test
    fun runnerRejectsEmptyAndPostShutdownDispatch() {
        val executor = ImmediateExecutorService()
        var probeRuns = 0
        val runner = DebugShellProbeRunner(
            executor = executor,
            mainPoster = { action -> action() },
            runProbe = { kind ->
                probeRuns += 1
                DebugShellProbeResult(kind, DebugShellProbeStatus.SUCCESS, "probe")
            },
            reportProbeResult = {},
        )

        runner.dispatch(emptyList())
        runner.shutdown()
        runner.dispatch(listOf(DebugShellProbeKind.SIGNED_API))

        assertTrue(executor.shutdownNowInvoked)
        assertEquals(0, executor.executedCommands)
        assertEquals(0, probeRuns)
    }
}

private class ImmediateExecutorService : AbstractExecutorService() {
    var executedCommands = 0
        private set
    var shutdownNowInvoked = false
        private set
    private var shutdown = false

    override fun execute(command: Runnable) {
        executedCommands += 1
        command.run()
    }

    override fun shutdown() {
        shutdown = true
    }

    override fun shutdownNow(): MutableList<Runnable> {
        shutdownNowInvoked = true
        shutdown = true
        return mutableListOf()
    }

    override fun isShutdown(): Boolean = shutdown

    override fun isTerminated(): Boolean = shutdown

    override fun awaitTermination(timeout: Long, unit: TimeUnit): Boolean = true
}
