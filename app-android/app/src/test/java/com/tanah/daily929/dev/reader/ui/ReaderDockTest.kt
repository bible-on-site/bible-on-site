package com.tanah.daily929.dev.reader.ui

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Availability of the reader dock's previous and next controls. */
class ReaderDockTest {
    /** Both adjacent perakim are reachable from the middle of the range. */
    @Test
    fun `steps in either direction between the first and last perek`() {
        assertTrue(canStepPerek(1..929, 465, -1))
        assertTrue(canStepPerek(1..929, 465, 1))
    }

    /** Neither control can navigate past its corresponding endpoint. */
    @Test
    fun `only the inward step is available at each boundary`() {
        assertFalse(canStepPerek(1..929, 1, -1))
        assertTrue(canStepPerek(1..929, 1, 1))
        assertTrue(canStepPerek(1..929, 929, -1))
        assertFalse(canStepPerek(1..929, 929, 1))
    }

    /** The initial unset perek is not a valid source for either step. */
    @Test
    fun `steps are unavailable before the reader has a perek`() {
        assertFalse(canStepPerek(1..929, 0, 1))
        assertFalse(canStepPerek(1..929, 0, -1))
    }
}
