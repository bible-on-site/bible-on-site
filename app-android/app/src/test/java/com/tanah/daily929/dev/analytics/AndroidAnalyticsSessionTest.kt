package com.tanah.daily929.dev.analytics

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

/** Activity-session duplicate policy for configuration recreation and process death. */
class AndroidAnalyticsSessionTest {
    /** Clears process-wide activity identity state so each policy case starts independently. */
    @After
    fun tearDown() = AndroidAnalytics.resetForTests()

    /** The same activity identity suppresses only recreation's unchanged replay; a new identity reports again. */
    @Test
    fun `configuration recreation suppresses one unchanged replay while process death reports a new session`() {
        val events = mutableListOf<Map<String, Any>>()
        AndroidAnalytics.configureForTests {
            ScreenViewEmitter { params -> events += params }
        }
        val home = AnalyticsScreens.forPage("HomePage")

        AndroidAnalytics.noteShellSession(FIRST_ACTIVITY)
        AndroidAnalytics.report(home)
        AndroidAnalytics.noteShellSession(FIRST_ACTIVITY)
        AndroidAnalytics.report(home)
        AndroidAnalytics.noteShellSession(SECOND_ACTIVITY)
        AndroidAnalytics.report(home)

        assertEquals(2, events.size)
        assertEquals(listOf("/", "/"), events.map { it["screen_class"] })
    }

    private companion object {
        const val FIRST_ACTIVITY = "activity-first"
        const val SECOND_ACTIVITY = "activity-second"
    }
}
