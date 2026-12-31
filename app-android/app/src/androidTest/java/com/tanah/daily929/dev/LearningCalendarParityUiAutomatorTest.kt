package com.tanah.daily929.dev

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.calendar.HebrewCalendar
import com.tanah.daily929.dev.calendar.HebrewDateFormatting
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset
import java.util.TimeZone
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Exercises the native learning calendar with fixed instants and schedule data. */
@RunWith(AndroidJUnit4::class)
class LearningCalendarParityUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)

    /** The visible date cell changes at Jerusalem dusk, not Los Angeles dusk. */
    @Test
    fun todayMovesAtJerusalemTzeitOutsideJerusalem() {
        val original = TimeZone.getDefault()
        try {
            TimeZone.setDefault(TimeZone.getTimeZone("America/Los_Angeles"))
            showCalendar(Instant.parse("2025-10-27T14:00:00Z"))
            await(By.desc("יום שני, ${dateLabel(1)} - בראשית ב (היום)"))

            showCalendar(Instant.parse("2025-10-27T17:00:00Z"))
            await(By.desc("יום שלישי, ${dateLabel(2)} - בראשית ג (היום)"))
            assertFalse(harness.device.hasObject(By.descContains("בראשית ב (היום)")))
        } finally {
            TimeZone.setDefault(original)
        }
    }

    /** Both parts of the merged review cell open Thursday's perek. */
    @Test
    fun fridayAndShabbatListTheWeekAndOpenThursday() {
        val opened = AtomicInteger()
        showCalendar(Instant.parse("2025-11-01T12:00:00Z"), opened::set)
        val friday = await(By.desc("יום שישי, ${dateLabel(5)} - שבת ${dateLabel(6)} - חזרה: $WEEK_RANGE (היום)"))
        val shabbat = await(By.desc("שבת, ${dateLabel(6)} - חזרה: $WEEK_RANGE"))
        await(By.text(WEEK_RANGE))
        await(By.text("חזרה"))

        val bounds = friday.visibleBounds
        harness.device.click(bounds.right - bounds.width() / 4, bounds.centerY())
        instrumentation.waitForIdleSync()
        assertEquals(5, opened.getAndSet(0))
        shabbat.click()
        instrumentation.waitForIdleSync()
        assertEquals(5, opened.get())
    }

    /** Projected dates show the asterisk and expose its meaning to accessibility. */
    @Test
    fun projectedDateShowsVisibleAndSpokenEstimatedMarkers() {
        val instant = LocalDate.ofEpochDay(calendarStartDay + PROJECTED_OFFSET).atTime(12, 0)
            .toInstant(ZoneOffset.UTC)
        showCalendar(instant)
        harness.clickResource("CalendarToday")

        val date = HebrewCalendar.unixDaysToHebrew(calendarStartDay + PROJECTED_OFFSET)
        val cell = await(By.desc("יום ראשון, ${dateLabel(PROJECTED_OFFSET)} - בראשית א (משוער) (היום)"))
        val marker = "${Gematria.toLetters(date.day)}*"
        val markerBounds = await(By.text(marker)).visibleBounds
        assertTrue(
            "Expected $marker to be rendered inside the projected cell",
            cell.visibleBounds.contains(markerBounds),
        )
    }

    private fun showCalendar(instant: Instant, onOpenPerek: (Int) -> Unit = {}) =
        composeLearningCalendar(harness, instrumentation, instant, onOpenPerek)

    private fun await(selector: androidx.test.uiautomator.BySelector) = awaitCalendarObject(harness, selector)
}

private const val PROJECTED_OFFSET = 1302L
private const val WEEK_RANGE = "בראשית א-ה"

private fun dateLabel(offset: Long): String =
    HebrewDateFormatting.formatDateNumber(HebrewCalendar.unixDaysToHebrew(calendarStartDay + offset).toDateNumber())
