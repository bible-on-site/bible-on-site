package com.tanah.daily929.dev.shell

import android.app.AlertDialog
import android.app.Activity
import com.tanah.daily929.dev.navigation.BackNavigationPolicy
import com.tanah.daily929.dev.navigation.ExitConfirmationController

/**
 * The single Back pipeline binding — system/gesture/predictive Back and the
 * capsule affordance land in the same consumption order with no parallel pop
 * handlers. The exit confirmation is the reference's single-Back protection:
 * repeated presses while it shows are swallowed.
 */
internal class ShellBackPipeline(
    private val activity: Activity,
    private val state: ShellState,
    private val navigator: ShellNavigator,
) {
    private val exitController = ExitConfirmationController(
        showPrompt = { completion -> showExitPrompt(completion) },
        exit = { activity.finish() },
    )

    /** Every Back input — system or capsule — funnels through this one decision point. */
    fun handleBackPress() {
        // The reader's foreground surfaces arbitrate first — fullscreen exit,
        // menu overlay, and selection mode all consume Back ahead of shell navigation.
        if (state.readerSurface?.backConsumed() == true) {
            return
        }
        val decision = BackNavigationPolicy.resolve(
            BackNavigationPolicy.BackState(
                transientSurfacePresent = state.indexPicker?.isShowing == true,
                navigationHistoryPresent = state.navigationModel.canPop(),
                exitPromptShowing = exitController.isPromptShowing,
                navigationInFlight = state.gate.isInFlight(),
            ),
        )
        when (decision) {
            BackNavigationPolicy.BackAction.CONSUME_TRANSIENT -> state.indexPicker?.dismiss()
            BackNavigationPolicy.BackAction.POP_NAVIGATION -> navigator.pop()
            BackNavigationPolicy.BackAction.SHOW_EXIT_CONFIRMATION -> exitController.request()
            BackNavigationPolicy.BackAction.SWALLOW -> Unit
        }
    }

    private fun showExitPrompt(completion: (Boolean) -> Unit) {
        AlertDialog.Builder(activity)
            .setTitle(ExitConfirmationController.TITLE)
            .setMessage(ExitConfirmationController.MESSAGE)
            .setPositiveButton(ExitConfirmationController.EXIT_LABEL) { _, _ -> completion(true) }
            .setNegativeButton(ExitConfirmationController.STAY_LABEL) { _, _ -> completion(false) }
            .setOnCancelListener { completion(false) }
            .show()
    }
}
