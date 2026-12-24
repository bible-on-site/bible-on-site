package com.tanah.daily929.dev.debugshell

import android.app.Activity
import android.os.Handler
import android.os.Looper
import com.tanah.daily929.dev.R
import java.util.concurrent.Executors

internal const val EXTRA_RUN_LEGACY_MIGRATION_PROBE = "com.tanah.daily929.dev.extra.RUN_LEGACY_MIGRATION_PROBE"
internal const val EXTRA_RUN_FIREBASE_CONTINUITY_PROBE = "com.tanah.daily929.dev.extra.RUN_FIREBASE_CONTINUITY_PROBE"
internal const val EXTRA_RUN_CONTENT_REFERENCES_PROBE = "com.tanah.daily929.dev.extra.RUN_CONTENT_REFERENCES_PROBE"

/**
 * Optional integer extra overriding the continuity seam's end-to-end SDK budget.
 * The upgrade harness always passes it so host and device share one deadline
 * structure; manual debug-shell launches fall back to the seam default.
 */
internal const val EXTRA_FIREBASE_CONTINUITY_SEAM_BUDGET_MS =
    "com.tanah.daily929.dev.extra.FIREBASE_CONTINUITY_SEAM_BUDGET_MS"

/**
 * Activity-facing composition root for the debug shell.
 *
 * The shell wiring, permission forwarding, probe scheduling, content creation,
 * and result-log plumbing live here so the launcher Activity remains a thin
 * lifecycle entry point.
 */
internal class DebugShellActivityController(
    private val activity: Activity,
) {
    private val contractShell = AndroidDebugContractShellFactory.create(
        activity,
        continuitySeamBudgetMs = activity.intent
            ?.getIntExtra(EXTRA_FIREBASE_CONTINUITY_SEAM_BUDGET_MS, 0)
            ?.takeIf { budgetMs -> budgetMs > 0 }
            ?.toLong()
            ?: AndroidFirebaseSdkSnapshotLoader.DEFAULT_SEAM_BUDGET_MS,
    )
    private val mainHandler = Handler(Looper.getMainLooper())
    private val resultLog = DebugShellResultLog(activity)
    private val probeRunner = DebugShellProbeRunner(
        executor = Executors.newSingleThreadExecutor(),
        mainPoster = { action -> mainHandler.post { action() } },
        runProbe = contractShell::run,
        reportProbeResult = ::reportProbeResult,
    )
    private val permissionCoordinator = LocalNetworkPermissionCoordinator(
        activity = activity,
        apiEndpointProvider = contractShell::signedApiEndpoint,
        dispatchProbes = probeRunner::dispatch,
        reportProbeResult = ::reportProbeResult,
    )
    private val content = DebugShellContent(
        context = activity,
        configurationEntries = contractShell.configurationEntries(),
        resultLogView = resultLog.view,
        onProbeSelection = ::runProbes,
    )
    private var destroyed = false

    /** Attaches the composed content view and writes the initial shell status. */
    fun onCreate() {
        activity.setContentView(content.create())
        resultLog.append(activity.getString(R.string.debug_shell_ready))
        val requested = buildList {
            if (activity.intent?.getBooleanExtra(EXTRA_RUN_LEGACY_MIGRATION_PROBE, false) == true) {
                add(DebugShellProbeKind.LEGACY_MIGRATION)
            }
            if (activity.intent?.getBooleanExtra(EXTRA_RUN_FIREBASE_CONTINUITY_PROBE, false) == true) {
                add(DebugShellProbeKind.FIREBASE_CONTINUITY)
            }
            if (activity.intent?.getBooleanExtra(EXTRA_RUN_CONTENT_REFERENCES_PROBE, false) == true) {
                add(DebugShellProbeKind.CONTENT_REFERENCES)
            }
        }
        if (requested.isNotEmpty()) {
            runProbes(requested)
        }
    }

    /** Cancels queued result rendering and stops pending probe work. */
    fun onDestroy() {
        destroyed = true
        mainHandler.removeCallbacksAndMessages(null)
        probeRunner.shutdown()
    }

    /** Forwards the Android permission result to the local-network coordinator. */
    fun onRequestPermissionsResult(requestCode: Int, grantResults: IntArray) {
        permissionCoordinator.onRequestPermissionsResult(requestCode, grantResults)
    }

    private fun runProbes(kinds: List<DebugShellProbeKind>) {
        if (destroyed) {
            return
        }
        val probeLabel = if (kinds.size == 1) kinds.single().logLabel else "all contract probes"
        resultLog.append(activity.getString(R.string.debug_shell_running, probeLabel))
        permissionCoordinator.dispatch(kinds)
    }

    private fun reportProbeResult(result: DebugShellProbeResult) {
        resultLog.append(result.render())
    }
}
