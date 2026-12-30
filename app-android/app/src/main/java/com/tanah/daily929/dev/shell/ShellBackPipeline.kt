package com.tanah.daily929.dev.shell

import android.app.Activity
import androidx.compose.runtime.staticCompositionLocalOf
import com.tanah.daily929.dev.navigation.BackNavigationPolicy
import com.tanah.daily929.dev.navigation.ExitConfirmationController
import com.tanah.daily929.dev.navigation.ShellRoute

internal val LocalShellBackPipeline = staticCompositionLocalOf<ShellBackPipeline?> { null }

/**
 * The single Back pipeline binding — system/gesture/predictive Back and the
 * capsule affordance land in the same consumption order with no parallel pop
 * handlers. The Material 3 exit prompt is a Compose surface, while the
 * injected state machine remains the exact host-tested contract.
 */
internal class ShellBackPipeline(
    private val activity: Activity,
    private val state: ShellState,
    private val navigator: ShellNavigator,
) {
    var dismissPreferencesCategory: (() -> Boolean)? = null

    private val exitController = ExitConfirmationController(
        showPrompt = { state.exitPromptVisible = true },
        exit = { activity.finish() },
    )

    /** Every Back input — system or capsule — funnels through this one decision point. */
    fun handleBackPress() {
        if (dismissTransient()) return
        val decision = BackNavigationPolicy.resolve(
            BackNavigationPolicy.BackState(
                transientSurfacePresent = state.indexPickerVisible,
                navigationHistoryPresent = state.navigationModel.canPop,
                exitPromptShowing = exitController.isPromptShowing,
                navigationInFlight = state.gate.isInFlight(),
            ),
        )
        when (decision) {
            BackNavigationPolicy.BackAction.CONSUME_TRANSIENT -> navigator.closeIndexPicker()
            BackNavigationPolicy.BackAction.POP_NAVIGATION -> navigator.pop()
            BackNavigationPolicy.BackAction.SHOW_EXIT_CONFIRMATION -> exitController.request()
            BackNavigationPolicy.BackAction.SWALLOW -> Unit
        }
    }

    /** Escape dismisses the foreground surface without popping the route or prompting to exit. */
    fun dismissTransient(): Boolean = when {
        state.exitPromptVisible -> {
            resolveExitPrompt(false)
            true
        }
        state.indexPickerVisible -> {
            navigator.closeIndexPicker()
            true
        }
        state.readerSurface?.backConsumed() == true -> true
        state.dismissParashaSelection?.invoke() == true -> true
        state.navigationModel.currentRoute() is ShellRoute.MoedDetail &&
            state.dismissMoedArticles?.invoke() == true -> true
        state.navigationModel.currentRoute() == ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PREFERENCES) ->
            dismissPreferencesCategory?.invoke() == true
        else -> state.dismissTanahpediaSearch?.invoke() == true
    }

    /** Re-arms the exit state machine after lifecycle restoration made the prompt visible. */
    fun restoreExitPromptIfVisible() {
        if (state.exitPromptVisible) {
            exitController.restorePrompt()
        }
    }

    /** Resolves the Compose exit confirmation through the one exit state machine. */
    fun resolveExitPrompt(accepted: Boolean) {
        state.exitPromptVisible = false
        exitController.resolve(accepted)
    }
}
