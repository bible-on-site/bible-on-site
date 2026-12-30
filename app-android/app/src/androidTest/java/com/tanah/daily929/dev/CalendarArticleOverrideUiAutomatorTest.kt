package com.tanah.daily929.dev

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.calendar.HebrewCalendar.HebrewDate
import com.tanah.daily929.dev.calendar.HebrewDateFormatting
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.GraphQLJson
import com.tanah.daily929.dev.startup.StarterSnapshotCache
import java.io.File
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Verifies the Hebrew-date assignment in the native perek reader's article panel. */
@RunWith(AndroidJUnit4::class)
class CalendarArticleOverrideUiAutomatorTest {
    private val harness = AdaptiveDeviceHarness(InstrumentationRegistry.getInstrumentation())
    private val device = harness.device

    /** A calendar-to-reader transition carries the selected date to the article list. */
    @Test
    fun openingACalendarDayShowsItsAssignedArticleInsteadOfTheDefault() {
        harness.assumeProductShellLane()
        withStarterFixture {
            harness.launchHome()
            openCalendarDay()
            assertTrue("the selected day's perek did not open", device.wait(
                Until.hasObject(resource(ID_PEREK_SOURCE).text(PEREK_TITLE)), ADAPTIVE_CONTENT_TIMEOUT_MS,
            ) == true)
            harness.clickResource(ID_ARTICLES_BUTTON)

            val panel = resource(ID_READER_ARTICLES_VIEW)
            assertTrue("the reader panel did not show the date-assigned article", device.wait(
                Until.hasObject(panel.hasDescendant(By.text(ASSIGNED_TITLE))), ADAPTIVE_CONTENT_TIMEOUT_MS,
            ) == true)
            assertFalse("the reader panel still shows the default article", device.hasObject(By.text(DEFAULT_TITLE)))
        }
    }

    private fun openCalendarDay() {
        clickInScroll(ID_HOME_SCROLL, resource("HomeCalendar"))
        val picker = checkNotNull(device.wait(
            Until.findObject(resource("CalendarCyclePicker")), ADAPTIVE_INTERACTION_TIMEOUT_MS,
        )) { "the calendar cycle picker did not appear" }
        (if (picker.isClickable) picker else checkNotNull(picker.findObject(By.clickable(true)))).click()
        checkNotNull(device.wait(Until.findObject(By.text("מחזור א'")), ADAPTIVE_INTERACTION_TIMEOUT_MS)) {
            "the first learning cycle was not offered"
        }.click()

        val date = HebrewDateFormatting.formatDateNumber(ASSIGNED_DATE.toDateNumber())
        clickInScroll("CalendarGrid", By.desc("יום ראשון, $date - $PEREK_TITLE"))
    }

    private fun clickInScroll(container: String, selector: BySelector) {
        val list = checkNotNull(device.wait(
            Until.findObject(resource(container)), ADAPTIVE_INTERACTION_TIMEOUT_MS,
        )) { "$container did not appear" }
        val child = list.findObject(selector) ?: list.scrollUntil(Direction.DOWN, Until.findObject(selector))
        checkNotNull(child) { "$selector did not appear inside $container" }.click()
    }

    private fun withStarterFixture(block: () -> Unit) {
        val directory = harness.context.filesDir
        val cache = File(directory, StarterSnapshotCache.CACHE_FILE_NAME)
        val previous = cache.takeIf(File::isFile)?.readBytes()
        val radios = listOf("wifi" to "wifi_on", "data" to "mobile_data")
        val enabledRadios = radios.filter { (_, setting) ->
            device.executeShellCommand("settings get global $setting").trim() != "0"
        }
        try {
            radios.forEach { (radio, _) -> device.executeShellCommand("svc $radio disable") }
            val fixture = GetStarterOperation.ResponseData(starterSnapshot())
            cache.writeText(GraphQLJson.format.encodeToString(GetStarterOperation.ResponseData.serializer(), fixture))
            block()
        } finally {
            if (previous == null) cache.delete() else cache.writeBytes(previous)
            enabledRadios.forEach { (radio, _) -> device.executeShellCommand("svc $radio enable") }
        }
    }

    private fun starterSnapshot() = GetStarterOperation.StarterSnapshot(
        revision = "calendar-article-override-test",
        authors = emptyList(),
        articles = listOf(
            GetStarterOperation.StarterArticle(1, SCHEDULED_PEREK, 1, null, DEFAULT_TITLE, 1),
            GetStarterOperation.StarterArticle(2, OTHER_PEREK, 1, null, ASSIGNED_TITLE, 1),
        ),
        perekArticlesCounters = List(PEREK_COUNT) { if (it + 1 in SCHEDULED_PEREK..OTHER_PEREK) 1 else 0 },
        articleHebrewDateOverrides = listOf(
            GetStarterOperation.ArticleHebrewDateOverride(2, ASSIGNED_DATE.month, ASSIGNED_DATE.day),
        ),
        perekIllustrations = emptyList(),
    )

    private fun resource(name: String) = By.res(ADAPTIVE_AUTOMATION_PACKAGE, name)

    private companion object {
        val ASSIGNED_DATE = HebrewDate(5775, 3, 29)
        const val SCHEDULED_PEREK = 1
        const val OTHER_PEREK = 2
        const val PEREK_COUNT = 929
        const val PEREK_TITLE = "בראשית א"
        const val DEFAULT_TITLE = "מאמר ברירת מחדל"
        const val ASSIGNED_TITLE = "מאמר משויך לתאריך"
    }
}
