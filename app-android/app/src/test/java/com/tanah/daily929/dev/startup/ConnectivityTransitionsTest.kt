package com.tanah.daily929.dev.startup

import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/** Verifies connectivity recovery for each foreground registration. */
class ConnectivityTransitionsTest {
    private var refreshes = 0
    private val transitions = ConnectivityTransitions { refreshes++ }

    /** An initially online app needs no recovery refresh. */
    @Test
    fun initialOnlineAndDuplicateOnlineDoNotRefresh() {
        val observe = transitions.start(hasInternet = true, validated = true)
        observe(true, true)
        observe(true, true)

        assertEquals(0, refreshes)
    }

    /** Both internet capability and validation are required. */
    @Test
    fun initialOfflineRefreshesOnlyWhenInternetIsValidated() {
        val observe = transitions.start(hasInternet = false, validated = false)
        observe(false, false)
        observe(true, false)
        observe(false, true)
        assertEquals(0, refreshes)

        observe(true, true)
        observe(true, true)
        assertEquals(1, refreshes)
    }

    /** Duplicate notifications cannot repeat a recovery. */
    @Test
    fun eachOfflinePeriodAllowsOneRecovery() {
        val observe = transitions.start(hasInternet = true, validated = true)
        observe(false, false)
        observe(false, false)
        observe(true, true)
        observe(true, true)
        assertEquals(1, refreshes)

        observe(true, false)
        observe(true, false)
        observe(true, true)
        assertEquals(2, refreshes)
    }

    /** Old registrations cannot refresh or alter the new baseline. */
    @Test
    fun restartReseedsAndIgnoresStoppedAndObsoleteObservations() {
        val stopped = transitions.start(hasInternet = false, validated = false)
        transitions.stop()
        stopped(true, true)
        assertEquals(0, refreshes)

        val restarted = transitions.start(hasInternet = true, validated = true)
        stopped(false, false)
        stopped(true, true)
        restarted(true, true)
        assertEquals(0, refreshes)

        restarted(false, false)
        stopped(true, true)
        assertEquals(0, refreshes)
        restarted(true, true)
        assertEquals(1, refreshes)
    }

    /** Failed work still consumes the current transition. */
    @Test
    fun failedRefreshDoesNotRepeatOrPreventTheNextRecovery() {
        val observe = ConnectivityTransitions {
            refreshes++
            if (refreshes == 1) throw IOException("First refresh failed")
        }.start(hasInternet = false, validated = false)

        assertThrows(IOException::class.java) { observe(true, true) }
        observe(true, true)
        assertEquals(1, refreshes)

        observe(false, false)
        observe(true, true)
        assertEquals(2, refreshes)
    }
}
