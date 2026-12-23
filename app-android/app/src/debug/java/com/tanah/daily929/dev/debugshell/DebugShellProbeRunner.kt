package com.tanah.daily929.dev.debugshell

import java.util.concurrent.ExecutorService

/**
 * Host-testable probe execution seam: probes run on the injected background executor,
 * while result rendering is posted back through the injected main-thread boundary.
 */
internal class DebugShellProbeRunner(
    private val executor: ExecutorService,
    private val mainPoster: (() -> Unit) -> Unit,
    private val runProbe: (DebugShellProbeKind) -> DebugShellProbeResult,
    private val reportProbeResult: (DebugShellProbeResult) -> Unit,
) {
    /** Executes [kinds] in order off the caller thread and posts their ordered results back. */
    fun dispatch(kinds: List<DebugShellProbeKind>) {
        if (kinds.isEmpty() || executor.isShutdown) {
            return
        }
        executor.execute {
            val results = kinds.map(runProbe)
            mainPoster {
                for (result in results) {
                    reportProbeResult(result)
                }
            }
        }
    }

    /** Stops pending probe work owned by this runner. */
    fun shutdown() {
        executor.shutdownNow()
    }
}
