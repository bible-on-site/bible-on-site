package com.tanah.daily929.dev.navigation

/**
 * The shared Back/Up consumption order as a pure decision function. Every
 * Back input — system/gesture/predictive Back or the in-app capsule — lands
 * in this one pipeline; there are no parallel pop handlers. The order is the
 * normative consumption sequence: transient surfaces first, then navigation,
 * then the root exit confirmation.
 */
object BackNavigationPolicy {

    /** What a single Back press should do given the shell's full state. */
    enum class BackAction {
        /** A page-owned transient surface consumes the press (picker, menu, selection…). */
        CONSUME_TRANSIENT,

        /** Shell navigation pops one level of the section stack. */
        POP_NAVIGATION,

        /** The press would leave the app — show the root exit confirmation. */
        SHOW_EXIT_CONFIRMATION,

        /** The exit dialog is already showing — swallow the repeated press. */
        SWALLOW,
    }

    /** Inputs the consumption decision needs — supplied fresh at every press. */
    data class BackState(
        /** Whether a page-owned transient surface currently exists. */
        val transientSurfacePresent: Boolean,
        /** Whether shell navigation history exists above the root. */
        val navigationHistoryPresent: Boolean,
        /** Whether the root exit confirmation is already on screen. */
        val exitPromptShowing: Boolean,
        /** Whether a navigation transition is currently in flight. */
        val navigationInFlight: Boolean,
    )

    /**
     * The normative consumption order. Presses landing inside an in-flight
     * transition window are consumed rather than double-popping — they report
     * as swallowed because no surface may act on them.
     */
    fun resolve(state: BackState): BackAction = when {
        state.exitPromptShowing -> BackAction.SWALLOW
        state.transientSurfacePresent -> BackAction.CONSUME_TRANSIENT
        state.navigationInFlight -> BackAction.SWALLOW
        state.navigationHistoryPresent -> BackAction.POP_NAVIGATION
        else -> BackAction.SHOW_EXIT_CONFIRMATION
    }

    /**
     * Capsule Back enabled derivation — exactly one state: navigation history
     * exists, or any page-owned transient surface does. A disabled Back is
     * non-actionable because the handler re-derives live state before routing.
     */
    fun backEnabled(navigationHistoryPresent: Boolean, transientSurfacePresent: Boolean): Boolean =
        navigationHistoryPresent || transientSurfacePresent
}
