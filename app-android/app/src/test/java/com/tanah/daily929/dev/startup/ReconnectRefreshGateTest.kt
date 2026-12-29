package com.tanah.daily929.dev.startup

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Covers refresh coalescing at the shell's connectivity boundary. */
class ReconnectRefreshGateTest {
    /** A completed offline attempt does not prevent the next fetch. */
    @Test
    fun `recovery starts a refresh after an offline failure has settled`() {
        val gate = ReconnectRefreshGate()
        assertTrue(gate.begin(reconnect = false))
        assertFalse(gate.finish())
        assertTrue(gate.begin(reconnect = true))
        assertFalse(gate.finish())
    }

    /** A reconnect cannot be lost behind the offline attempt. */
    @Test
    fun `recovery during a refresh queues exactly one follow-up`() {
        val gate = ReconnectRefreshGate()
        assertTrue(gate.begin(reconnect = false))
        assertFalse(gate.begin(reconnect = true))
        assertFalse(gate.begin(reconnect = true))
        assertTrue(gate.finish())
        assertTrue(gate.begin(reconnect = false))
        assertFalse(gate.finish())
    }

    /** Foreground refreshes still coalesce as before. */
    @Test
    fun `duplicate foreground refreshes do not queue a follow-up`() {
        val gate = ReconnectRefreshGate()
        assertTrue(gate.begin(reconnect = false))
        assertFalse(gate.begin(reconnect = false))
        assertFalse(gate.finish())
    }
}
