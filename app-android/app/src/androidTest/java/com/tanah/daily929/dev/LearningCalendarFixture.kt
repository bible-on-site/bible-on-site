package com.tanah.daily929.dev

import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import android.app.Instrumentation
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.calendar.HebrewCalendar
import com.tanah.daily929.dev.catalog.CatalogPerek
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.catalog.PerekSchedule
import com.tanah.daily929.dev.catalog.PerekScheduleLoader
import com.tanah.daily929.dev.shell.calendar.LearningCalendarHost
import com.tanah.daily929.dev.shell.calendar.LearningCalendarScreen
import com.tanah.daily929.dev.shell.calendar.LearningCalendarState
import com.tanah.daily929.dev.shell.theme.BibleOnSiteTheme
import java.time.Instant
import java.time.LocalDate

/** First day of the synthetic fixture cycle — one perek per weekday, five per week. */
internal val calendarStartDay = LocalDate.of(2025, 10, 26).toEpochDay()

/** The fixture schedule: 929 perakim over consecutive study weeks from [calendarStartDay]. */
internal val calendarSchedule: PerekSchedule = PerekScheduleLoader.build(
    (0 until 929).map { index ->
        val day = HebrewCalendar.unixDaysToHebrew(calendarStartDay + index / 5 * 7L + index % 5)
        Triple(index + 1, 1, day.toDateNumber().toString())
    },
)

/** The fixture catalog: every perek attributed to בראשית, matching the parity tests' cell labels. */
internal val calendarCatalog = PerekCatalog(
    (1..929).associateWith { CatalogPerek(it, 1, "בראשית", it, null, "", 1) },
)

/** Composes the native learning calendar at a fixed instant with the fixture data. */
internal fun composeLearningCalendar(
    harness: AdaptiveDeviceHarness,
    instrumentation: Instrumentation,
    instant: Instant,
    onOpenPerek: (Int) -> Unit = {},
) {
    harness.launchHome()
    val activity = checkNotNull(instrumentation.resumedActivity()) as ComponentActivity
    instrumentation.runOnMainSync {
        activity.setContent {
            BibleOnSiteTheme {
                Box(Modifier.fillMaxSize().semantics { testTagsAsResourceId = true }) {
                    LearningCalendarScreen(
                        calendar = remember { LearningCalendarState() },
                        schedule = calendarSchedule,
                        catalog = calendarCatalog,
                        host = LearningCalendarHost(false, Float.MAX_VALUE, onOpenPerek),
                        nowMillis = instant::toEpochMilli,
                    )
                }
            }
        }
    }
    awaitCalendarObject(harness, By.res(ADAPTIVE_AUTOMATION_PACKAGE, "CalendarGrid"))
}

/** Waits for a calendar object with the interaction timeout, failing with the selector. */
internal fun awaitCalendarObject(harness: AdaptiveDeviceHarness, selector: BySelector) = checkNotNull(
    harness.device.wait(Until.findObject(selector), ADAPTIVE_INTERACTION_TIMEOUT_MS),
) { "$selector did not appear in the learning calendar" }
