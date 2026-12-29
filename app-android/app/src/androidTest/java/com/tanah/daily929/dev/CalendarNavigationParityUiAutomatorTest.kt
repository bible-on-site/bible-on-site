package com.tanah.daily929.dev

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.Until
import androidx.test.uiautomator.waitForStableInActiveWindow
import com.tanah.daily929.dev.calendar.HebrewDateFormatting
import com.tanah.daily929.dev.calendar.learning.yearLabel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Verifies calendar navigation in the product shell, with the bundled study schedule. */
@RunWith(AndroidJUnit4::class)
class CalendarNavigationParityUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val home = HomeShellRobot(instrumentation)
    private val device = harness.device

    /** Back restores the selected historical month and the exact visible location of its scrolled day. */
    @Test
    fun backFromScheduledPerekRestoresCalendarMonthAndScrollPosition() {
        harness.assumeProductShellLane()
        device.withDisplaySize(DISPLAY_WIDTH, DISPLAY_HEIGHT) {
            try {
                home.startOffline()
                home.scrollTo("HomeCalendar").click()
                verifyCalendarRoundTrip()
            } finally {
                home.restore()
            }
        }
    }

    private fun verifyCalendarRoundTrip() {
        openTevetOfFirstCycle()
        val monthTitle = By.text("טבת ${yearLabel(FIRST_CYCLE_YEAR)}")
        await(monthTitle)
        awaitStableLayout()

        val day = By.descContains("${HebrewDateFormatting.formatDateNumber(SCHEDULED_DATE)} - $PEREK_TITLE")
        val calendarGrid = resource("CalendarGrid")
        val grid = await(calendarGrid)
        assertFalse("The scheduled day must start below the visible grid", grid.hasObject(day))
        grid.setGestureMarginPercentage(GESTURE_MARGIN)
        checkNotNull(grid.scrollUntil(Direction.DOWN, Until.findObject(day))) {
            "Scheduled day did not scroll into view"
        }
        awaitStableLayout()
        val visibleDay = await(day)
        val before = visibleDay.visibleBounds
        visibleDay.click()

        await(resource("PerekSource").text(PEREK_TITLE), ADAPTIVE_CONTENT_TIMEOUT_MS)
        assertTrue(
            "The calendar grid did not give way to the reader",
            device.wait(Until.gone(calendarGrid), ADAPTIVE_INTERACTION_TIMEOUT_MS) == true,
        )
        assertTrue("Back was not dispatched", device.pressBack())
        val restoredGrid = await(calendarGrid)
        awaitStableLayout()
        val restoredDay = checkNotNull(restoredGrid.findObject(day)) { "Back did not restore the scrolled day" }
        assertEquals("Back moved the visible day within the grid", before, restoredDay.visibleBounds)
        if (!device.hasObject(monthTitle)) {
            restoredGrid.setGestureMarginPercentage(GESTURE_MARGIN)
            restoredGrid.scrollUntil(Direction.UP, Until.findObject(monthTitle))
        }
        await(monthTitle)
    }

    private fun openTevetOfFirstCycle() {
        val picker = await(resource("CalendarCyclePicker"))
        (if (picker.isClickable) picker else checkNotNull(picker.findObject(By.clickable(true)))).click()
        await(By.text("מחזור א'")).click()
        await(By.text("כסלו ${yearLabel(FIRST_CYCLE_YEAR)}"))
        awaitStableLayout()
        await(resource("CalendarNextMonth")).click()
    }

    private fun awaitStableLayout() {
        assertFalse("Calendar accessibility layout did not stabilize", device
            .waitForStableInActiveWindow(requireStableScreenshot = false).isTimeout)
    }

    private fun await(selector: BySelector, timeoutMs: Long = ADAPTIVE_INTERACTION_TIMEOUT_MS) =
        checkNotNull(device.wait(Until.findObject(selector), timeoutMs)) { "Missing $selector" }

    private fun resource(id: String) = By.res(ADAPTIVE_AUTOMATION_PACKAGE, id)

    private companion object {
        const val DISPLAY_WIDTH = 720
        const val DISPLAY_HEIGHT = 900
        const val FIRST_CYCLE_YEAR = 5775
        const val SCHEDULED_DATE = 57750428
        const val PEREK_TITLE = "בראשית כב"
        const val GESTURE_MARGIN = 0.2f
    }
}
