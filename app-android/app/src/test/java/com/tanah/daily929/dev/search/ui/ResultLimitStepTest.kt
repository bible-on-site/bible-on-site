package com.tanah.daily929.dev.search.ui

import org.junit.Assert.assertEquals
import org.junit.Test

/** The Search options stepper uses five-result moves and bounds. */
class ResultLimitStepTest {
    /** Each direction moves the result limit by five. */
    @Test
    fun stepsByFive() {
        assertEquals(15, ResultLimitStep.Increase.applyTo(10))
        assertEquals(5, ResultLimitStep.Decrease.applyTo(10))
    }

    /** Stepping at an endpoint keeps the limit within the picker range. */
    @Test
    fun clampsAtBothEndpoints() {
        assertEquals(5, ResultLimitStep.Decrease.applyTo(5))
        assertEquals(50, ResultLimitStep.Increase.applyTo(50))
    }
}
