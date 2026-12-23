package com.tanah.daily929.dev

import android.app.Activity
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.tanah.daily929.dev.debugshell.AndroidDebugContractShellFactory
import com.tanah.daily929.dev.debugshell.DebugContractShell
import com.tanah.daily929.dev.debugshell.DebugShellProbeKind
import com.tanah.daily929.dev.debugshell.LocalNetworkPermissionCoordinator
import java.util.concurrent.Executors

private const val TITLE_TEXT_SIZE_SP = 20f
private const val HEADING_TEXT_SIZE_SP = 16f
private const val BODY_TEXT_SIZE_SP = 14f
private const val LOG_TEXT_SIZE_SP = 12f
private const val CONTENT_PADDING_DP = 16
private const val SECTION_SPACING_DP = 10

/** Debug-only launchable shell for exercising the native contract layer. */
class MainActivity : Activity() {
    private val executor = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private lateinit var contractShell: DebugContractShell
    private lateinit var localNetworkPermissionCoordinator: LocalNetworkPermissionCoordinator
    private lateinit var resultLog: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        contractShell = AndroidDebugContractShellFactory.create(this)
        localNetworkPermissionCoordinator = LocalNetworkPermissionCoordinator(
            activity = this,
            apiEndpointProvider = contractShell::signedApiEndpoint,
            dispatchProbes = ::dispatchProbes,
            reportProbeResult = { result -> appendLog(result.render()) },
        )
        resultLog = TextView(this).apply {
            textSize = LOG_TEXT_SIZE_SP
            setTextIsSelectable(true)
        }
        setContentView(createContentView())
        appendLog(getString(R.string.debug_shell_ready))
    }

    override fun onDestroy() {
        mainHandler.removeCallbacksAndMessages(null)
        executor.shutdownNow()
        super.onDestroy()
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        localNetworkPermissionCoordinator.onRequestPermissionsResult(requestCode, grantResults)
    }

    private fun createContentView(): View {
        val content = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val padding = dp(CONTENT_PADDING_DP)
            setPadding(padding, padding, padding, padding)
        }
        content.addView(textView(getString(R.string.debug_shell_title), TITLE_TEXT_SIZE_SP))
        content.addView(textView(getString(R.string.debug_shell_configuration_heading), HEADING_TEXT_SIZE_SP))
        for (entry in contractShell.configurationEntries()) {
            content.addView(
                textView(
                    getString(R.string.debug_shell_configuration_row, entry.label, entry.value),
                    BODY_TEXT_SIZE_SP,
                ),
            )
        }
        content.addView(spacingView())
        content.addView(button(getString(R.string.debug_shell_run_all), DebugShellProbeKind.entries.toList()))
        content.addView(
            button(getString(R.string.debug_shell_probe_signed_api), listOf(DebugShellProbeKind.SIGNED_API)),
        )
        content.addView(
            button(getString(R.string.debug_shell_probe_bundled_sqlite), listOf(DebugShellProbeKind.BUNDLED_SQLITE)),
        )
        content.addView(
            button(getString(R.string.debug_shell_probe_storage), listOf(DebugShellProbeKind.STORAGE_ROUND_TRIP)),
        )
        content.addView(
            button(
                getString(R.string.debug_shell_probe_diagnostics),
                listOf(DebugShellProbeKind.DIAGNOSTICS_DEGRADATION),
            ),
        )
        content.addView(spacingView())
        content.addView(textView(getString(R.string.debug_shell_results_heading), HEADING_TEXT_SIZE_SP))
        content.addView(resultLog)
        return ScrollView(this).apply {
            fitsSystemWindows = true
            addView(content)
        }
    }

    private fun textView(value: String, sizeSp: Float): TextView = TextView(this).apply {
        text = value
        textSize = sizeSp
    }

    private fun spacingView(): View = View(this).apply {
        layoutParams = LinearLayout.LayoutParams(1, dp(SECTION_SPACING_DP))
    }

    private fun button(label: String, kinds: List<DebugShellProbeKind>): Button = Button(this).apply {
        text = label
        setOnClickListener { runProbes(kinds) }
    }

    private fun runProbes(kinds: List<DebugShellProbeKind>) {
        if (executor.isShutdown) {
            return
        }
        val probeLabel = if (kinds.size == 1) kinds.single().logLabel else "all contract probes"
        appendLog(getString(R.string.debug_shell_running, probeLabel))
        localNetworkPermissionCoordinator.dispatch(kinds)
    }

    private fun dispatchProbes(kinds: List<DebugShellProbeKind>) {
        if (kinds.isEmpty() || executor.isShutdown) {
            return
        }
        executor.execute {
            val results = kinds.map(contractShell::run)
            mainHandler.post {
                for (result in results) {
                    appendLog(result.render())
                }
            }
        }
    }

    private fun appendLog(line: String) {
        resultLog.append(line)
        resultLog.append("\n")
    }

    private fun dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()
}
