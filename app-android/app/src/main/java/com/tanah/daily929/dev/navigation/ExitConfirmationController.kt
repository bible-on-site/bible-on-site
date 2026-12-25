package com.tanah.daily929.dev.navigation

/**
 * Single-Back root exit protection, ported from the reference: a press that
 * would leave the app always consumes and raises the confirmation instead —
 * repeated presses while the dialog shows are swallowed rather than stacking
 * dialogs or slipping past. The prompt and exit primitives are injected
 * edges so the state machine is host-testable.
 */
class ExitConfirmationController(
    /** Shows the confirmation and reports the user's choice asynchronously through [completion]. */
    private val showPrompt: (completion: (accepted: Boolean) -> Unit) -> Unit,
    /** Performs the platform exit after an affirmative choice. */
    private val exit: () -> Unit,
) {
    /** Whether the confirmation dialog is currently on screen. */
    var isPromptShowing: Boolean = false
        private set

    /**
     * Records a Back press that would exit the app. The press is always
     * consumed: while the dialog is up the repeat is swallowed.
     */
    fun request() {
        if (isPromptShowing) {
            return
        }
        isPromptShowing = true
        showPrompt { accepted -> resolve(accepted) }
    }

    /** Re-arms the state machine when lifecycle restoration already recreated the visible prompt. */
    fun restorePrompt() {
        isPromptShowing = true
    }

    /** Resolves the visible prompt once, regardless of whether it was requested or restored. */
    fun resolve(accepted: Boolean) {
        if (!isPromptShowing) {
            return
        }
        isPromptShowing = false
        if (accepted) {
            exit()
        }
    }

    /** Exit-confirmation dialog copy constants. */
    companion object {
        /** Dialog title copy — the app name. */
        const val TITLE = "תנ\"ך על הפרק"

        /** Dialog message copy. */
        const val MESSAGE = "מקווים שהלימוד היה מועיל, להתראות בפרק הבא!"

        /** Destructive exit action label. */
        const val EXIT_LABEL = "צא מהישומון"

        /** Neutral stay action label. */
        const val STAY_LABEL = "המשך ללמוד"
    }
}
