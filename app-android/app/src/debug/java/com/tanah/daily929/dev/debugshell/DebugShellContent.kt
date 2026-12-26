package com.tanah.daily929.dev.debugshell

import android.content.Context
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.shell.theme.AlHeperekFace
import com.tanah.daily929.dev.shell.theme.alHeperekTextView

private const val TITLE_TEXT_SIZE_SP = 20f
private const val HEADING_TEXT_SIZE_SP = 16f
private const val BODY_TEXT_SIZE_SP = 14f
private const val CONTENT_PADDING_DP = 16
private const val SECTION_SPACING_DP = 10

/** Debug shell content layout, with probe selection delegated to the activity wiring layer. */
internal class DebugShellContent(
    private val context: Context,
    private val configurationEntries: List<DebugShellConfigurationEntry>,
    private val resultLogView: View,
    private val onProbeSelection: (List<DebugShellProbeKind>) -> Unit,
) {
    /** Builds the scrollable shell content view. */
    fun create(): View {
        val content = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            val padding = dp(CONTENT_PADDING_DP)
            setPadding(padding, padding, padding, padding)
        }
        content.addView(textView(context.getString(R.string.debug_shell_title), TITLE_TEXT_SIZE_SP))
        content.addView(textView(context.getString(R.string.debug_shell_configuration_heading), HEADING_TEXT_SIZE_SP))
        for (entry in configurationEntries) {
            content.addView(
                textView(
                    context.getString(R.string.debug_shell_configuration_row, entry.label, entry.value),
                    BODY_TEXT_SIZE_SP,
                ),
            )
        }
        content.addView(spacingView())
        content.addView(button(context.getString(R.string.debug_shell_run_all), DebugShellProbeKind.entries.toList()))
        content.addView(
            button(context.getString(R.string.debug_shell_probe_signed_api), listOf(DebugShellProbeKind.SIGNED_API)),
        )
        content.addView(
            button(
                context.getString(R.string.debug_shell_probe_bundled_sqlite),
                listOf(DebugShellProbeKind.BUNDLED_SQLITE),
            ),
        )
        content.addView(
            button(
                context.getString(R.string.debug_shell_probe_storage),
                listOf(DebugShellProbeKind.STORAGE_ROUND_TRIP),
            ),
        )
        content.addView(
            button(
                context.getString(R.string.debug_shell_probe_legacy_migration),
                listOf(DebugShellProbeKind.LEGACY_MIGRATION),
            ),
        )
        content.addView(
            button(
                context.getString(R.string.debug_shell_probe_diagnostics),
                listOf(DebugShellProbeKind.DIAGNOSTICS_DEGRADATION),
            ),
        )
        content.addView(spacingView())
        content.addView(textView(context.getString(R.string.debug_shell_results_heading), HEADING_TEXT_SIZE_SP))
        content.addView(resultLogView)
        return ScrollView(context).apply {
            fitsSystemWindows = true
            addView(content)
        }
    }

    private fun textView(value: String, sizeSp: Float): TextView = alHeperekTextView(context).apply {
        text = value
        textSize = sizeSp
    }

    private fun spacingView(): View = View(context).apply {
        layoutParams = LinearLayout.LayoutParams(1, dp(SECTION_SPACING_DP))
    }

    private fun button(label: String, kinds: List<DebugShellProbeKind>): Button = Button(context).apply {
        typeface = AlHeperekFace.SemiBold.load(context)
        text = label
        setOnClickListener { onProbeSelection(kinds) }
    }

    private fun dp(value: Int): Int = (value * context.resources.displayMetrics.density).toInt()
}
