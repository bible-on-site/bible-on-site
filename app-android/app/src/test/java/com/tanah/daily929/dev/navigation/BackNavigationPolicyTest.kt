package com.tanah.daily929.dev.navigation

import com.tanah.daily929.dev.navigation.BackNavigationPolicy.BackAction
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** The shared Back/Up consumption order — one pipeline, no parallel pop handlers. */
class BackNavigationPolicyTest {

    /** Transient surfaces consume before navigation. */
    @Test
    fun `transient surfaces consume before navigation`() {
        val action = BackNavigationPolicy.resolve(
            state(transient = true, history = true),
        )
        assertEquals(BackAction.CONSUME_TRANSIENT, action)
    }

    /** Navigation pops when no transient exists. */
    @Test
    fun `navigation pops when no transient exists`() {
        val action = BackNavigationPolicy.resolve(state(history = true))
        assertEquals(BackAction.POP_NAVIGATION, action)
    }

    /** The root back press shows the exit confirmation. */
    @Test
    fun `the root back press shows the exit confirmation`() {
        val action = BackNavigationPolicy.resolve(state())
        assertEquals(BackAction.SHOW_EXIT_CONFIRMATION, action)
    }

    /** Presses while the exit dialog shows are swallowed. */
    @Test
    fun `presses while the exit dialog shows are swallowed`() {
        val action = BackNavigationPolicy.resolve(state(exitShowing = true, history = true, transient = true))
        assertEquals(
            "the exit dialog owns the press no matter what lies beneath",
            BackAction.SWALLOW,
            action,
        )
    }

    /** Presses inside an in-flight transition are consumed rather than double-popping. */
    @Test
    fun `presses inside an in-flight transition are consumed rather than double-popping`() {
        val action = BackNavigationPolicy.resolve(state(history = true, inFlight = true))
        assertEquals(BackAction.SWALLOW, action)
    }

    /** Transients outrank the in-flight window exactly like the reference order. */
    @Test
    fun `transients outrank the in-flight window exactly like the reference order`() {
        val action = BackNavigationPolicy.resolve(state(transient = true, inFlight = true, history = true))
        assertEquals(BackAction.CONSUME_TRANSIENT, action)
    }

    /** Capsule back enabled follows history or transients exactly. */
    @Test
    fun `capsule back enabled follows history or transients exactly`() {
        assertTrue(BackNavigationPolicy.backEnabled(navigationHistoryPresent = true, transientSurfacePresent = false))
        assertTrue(BackNavigationPolicy.backEnabled(navigationHistoryPresent = false, transientSurfacePresent = true))
        assertFalse(BackNavigationPolicy.backEnabled(navigationHistoryPresent = false, transientSurfacePresent = false))
    }

    private fun state(
        transient: Boolean = false,
        history: Boolean = false,
        exitShowing: Boolean = false,
        inFlight: Boolean = false,
    ) = BackNavigationPolicy.BackState(
        transientSurfacePresent = transient,
        navigationHistoryPresent = history,
        exitPromptShowing = exitShowing,
        navigationInFlight = inFlight,
    )
}
