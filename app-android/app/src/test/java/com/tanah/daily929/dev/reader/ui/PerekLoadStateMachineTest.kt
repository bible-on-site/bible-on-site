package com.tanah.daily929.dev.reader.ui

import com.tanah.daily929.dev.reader.ui.PerekLoadStateMachine.StartResult
import com.tanah.daily929.dev.reader.ui.PerekReaderController.LoadState
import com.tanah.daily929.dev.reader.ui.PerekReaderController.PerekPayload
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val SELECTED_PEREK = 70
private const val PREVIOUS_PEREK = 69
private const val NEXT_PEREK = 71

/** The per-perek load memoization contract of the reader pipeline. */
class PerekLoadStateMachineTest {

    /** The exact startup bind storm cannot invalidate the selected perek. */
    @Test
    fun `startup bind interleaving keeps the selected perek load live`() {
        val machine = PerekLoadStateMachine()
        val selectedStart = machine.start(SELECTED_PEREK, foreground = true)
        val duplicateSelectedStart = machine.start(SELECTED_PEREK, foreground = true)
        val previousStart = machine.start(PREVIOUS_PEREK, foreground = true)
        val nextStart = machine.start(NEXT_PEREK, foreground = true)

        assertEquals(StartResult.Joined, duplicateSelectedStart)
        assertTrue(machine.finish(PREVIOUS_PEREK, tokenOf(previousStart), loadedPayload(PREVIOUS_PEREK)))
        assertTrue(machine.finish(NEXT_PEREK, tokenOf(nextStart), loadedPayload(NEXT_PEREK)))
        assertEquals(LoadState.Loading, machine.state(SELECTED_PEREK))
        assertTrue(machine.finish(SELECTED_PEREK, tokenOf(selectedStart), loadedPayload(SELECTED_PEREK)))
        assertTrue(machine.state(SELECTED_PEREK) is LoadState.Loaded)
    }

    /** A foreground navigation promotes an in-flight preload instead of restarting it. */
    @Test
    fun `foreground navigation joins and promotes an in-flight preload`() {
        val machine = PerekLoadStateMachine()
        machine.start(SELECTED_PEREK, foreground = false)

        val foregroundStart = machine.start(SELECTED_PEREK, foreground = true)

        assertEquals(StartResult.Joined, foregroundStart)
        assertTrue(machine.isForeground(SELECTED_PEREK))
    }

    /** A stale attempt's failure never overwrites the newer attempt's success. */
    @Test
    fun `a stale failure never overwrites a concurrent successful retry`() {
        val machine = PerekLoadStateMachine()
        val firstStart = machine.start(SELECTED_PEREK, foreground = true)
        machine.finish(SELECTED_PEREK, tokenOf(firstStart), LoadState.Failed("database unavailable"))
        val retryStart = machine.start(SELECTED_PEREK, foreground = true)
        assertTrue(machine.finish(SELECTED_PEREK, tokenOf(retryStart), loadedPayload(SELECTED_PEREK)))

        assertFalse(machine.finish(SELECTED_PEREK, tokenOf(firstStart), LoadState.Failed("stale failure")))
        assertTrue(machine.state(SELECTED_PEREK) is LoadState.Loaded)
    }

    /** A failed load remains retryable and the retry gets a fresh token. */
    @Test
    fun `a failed load remains retryable`() {
        val machine = PerekLoadStateMachine()
        val firstStart = machine.start(SELECTED_PEREK, foreground = true)
        val failure = LoadState.Failed("database unavailable")
        assertTrue(machine.finish(SELECTED_PEREK, tokenOf(firstStart), failure))

        val retryStart = machine.start(SELECTED_PEREK, foreground = true)

        assertTrue(retryStart is StartResult.Started)
        assertNotEquals(tokenOf(firstStart), tokenOf(retryStart))
    }

    private fun tokenOf(result: StartResult): Int = (result as StartResult.Started).token

    private fun loadedPayload(perekId: Int): LoadState = LoadState.Loaded(
        PerekPayload(
            perekId = perekId,
            pesukim = emptyList(),
            progressUnits = emptyList(),
            totalWords = null,
            estimatedSeconds = null,
            hebrewDateText = "",
        ),
    )
}
