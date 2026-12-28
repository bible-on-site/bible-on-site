package com.tanah.daily929.dev

import android.graphics.Point
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Home as the navigation root: the capsule, every tile's destination, and repeated taps. */
@RunWith(AndroidJUnit4::class)
class HomeNavigationParityUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val robot = HomeShellRobot(instrumentation)
    private val device = robot.device

    /** Launches Home offline from default preferences. */
    @Before
    fun start() = robot.startOffline()

    /** Restores connectivity and the preferences the test changed. */
    @After
    fun restore() = robot.restore()

    /** The root offers no drawer: the capsule is exactly Back (inert at the root) and Home. */
    @Test
    fun rootIsHomeWithBackAndHomeCapsuleAndNoDrawer() {
        robot.resource("TopBarHomeButton")
        assertFalse(robot.resource("TopBarBackButton").isEnabled)

        // Clear of the system's edge gestures, ending off the card so that no drag counts as a tap on it.
        val y = device.displayHeight / 2
        val inset = device.displayWidth / 8
        device.swipe(inset, y, device.displayWidth - 1, y, SWIPE_STEPS)
        device.waitForIdle()
        device.swipe(device.displayWidth - inset, y, 0, y, SWIPE_STEPS)
        device.waitForIdle()

        robot.resource("HomeDailyPerek")
        robot.resource("HomePreferences")
        assertFalse(device.hasObject(robot.res("TopBarMenuButton")))
    }

    /** The capsule Home button unwinds any depth at once. */
    @Test
    fun homeButtonReturnsFromDepthInOneAction() {
        robot.scrollTo(PARASHA_TILE).click()
        robot.resource(PARASHA_LIST)
        robot.resource(PARASHA_ROW).click()
        robot.resource(PARASHA_READER)

        robot.resource("TopBarHomeButton").click()

        robot.resource(HOME)
        assertTrue(robot.hides(robot.res(PARASHA_READER)))
        assertFalse(robot.resource("TopBarBackButton").isEnabled)
    }

    /** Each tile opens its own destination, and one Back returns home. */
    @Test
    fun everyTileNavigatesAndBackReturnsHome() {
        robot.enableMasora()
        for ((tile, marker) in tileDestinations()) {
            robot.scrollTo(tile).click()
            assertShows(tile, marker)
            device.pressBack()
            assertTrue("Back from $tile", robot.shows(robot.res(HOME)))
            assertTrue("$tile left open", robot.hides(marker))
        }
    }

    /** A rapid second tap neither stacks a copy nor lands on the arriving page, so one Back is always enough. */
    @Test
    fun rapidDoubleTapNeverStacksADestinationTwice() {
        robot.enableMasora()
        for ((tile, marker) in tileDestinations()) {
            doubleTap(robot.scrollTo(tile).visibleCenter)
            assertShows(tile, marker)
            device.pressBack()
            assertTrue("One Back from double-tapped $tile", robot.shows(robot.res(HOME)))
        }

        robot.scrollTo(PARASHA_TILE).click()
        robot.resource(PARASHA_LIST)
        doubleTap(robot.resource(PARASHA_ROW).visibleCenter)
        robot.resource(PARASHA_READER)
        device.pressBack()
        robot.resource(PARASHA_LIST)
    }

    private fun doubleTap(point: Point) {
        repeat(2) {
            val downTime = SystemClock.uptimeMillis()
            for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
                val event = MotionEvent.obtain(
                    downTime, SystemClock.uptimeMillis(), action, point.x.toFloat(), point.y.toFloat(), 0,
                )
                event.source = InputDevice.SOURCE_TOUCHSCREEN
                assertTrue(instrumentation.uiAutomation.injectInputEvent(event, true))
                event.recycle()
            }
        }
    }

    /** The index picker overlays home; every other destination replaces it. */
    private fun assertShows(tile: String, marker: BySelector) {
        if (tile != "HomeIndex") {
            assertTrue("$tile stayed on home", robot.hides(robot.res(HOME)))
        }
        assertTrue("$tile did not open its destination", robot.shows(marker))
    }

    /** Every tile in grid order with a node only its destination renders. */
    private fun tileDestinations() = listOf(
        "HomeIndex" to robot.res("HomeIndexPicker"),
        "HomeCalendar" to robot.res("CalendarContentColumn"),
        PARASHA_TILE to robot.res(PARASHA_LIST),
        "HomeTanahpedia" to robot.res("TanahpediaSearchTitle"),
        "HomeMasora" to robot.res("MasoraReaderSurface"),
        "HomeMoadim" to By.text("מועדים על הפרק"),
        "HomeAuthors" to robot.res("AuthorsSearchInput"),
        "HomeBulletin" to By.text("עלון יומי"),
        "HomeContact" to By.text("יצירת קשר"),
        "HomeDonations" to By.text("תרומות"),
        "HomeTerms" to By.text("תנאי שימוש"),
    )

    private companion object {
        const val SWIPE_STEPS = 60
        const val HOME = "HomeScrollView"
        const val PARASHA_TILE = "HomeParasha"
        const val PARASHA_LIST = "ParashaListScreen"
        const val PARASHA_ROW = "ParashaListItem"
        const val PARASHA_READER = "ParashaReaderScreen"
    }
}
