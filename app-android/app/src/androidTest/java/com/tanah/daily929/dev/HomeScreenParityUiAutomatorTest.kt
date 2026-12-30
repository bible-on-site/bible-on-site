package com.tanah.daily929.dev

import android.content.Context
import android.content.ContextWrapper
import android.os.Handler
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.search.ui.SearchAutomation
import com.tanah.daily929.dev.shell.FeaturedCardBinder
import com.tanah.daily929.dev.shell.ShellState
import com.tanah.daily929.dev.shell.home.FeaturedCard
import com.tanah.daily929.dev.shell.home.FeaturedCardUiState
import com.tanah.daily929.dev.shell.theme.BibleOnSiteTheme
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicInteger
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** The home screen's featured card, masora reflow and search entry, offline. */
@RunWith(AndroidJUnit4::class)
class HomeScreenParityUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val robot = HomeShellRobot(instrumentation)
    private val device = robot.device

    /** Launches Home offline from default preferences. */
    @Before
    fun start() = robot.startOffline()

    /** Restores connectivity and the preferences the test changed. */
    @After
    fun restore() = robot.restore()

    /** The card follows the perek-to-load preference on the next appearance. */
    @Test
    fun lastLearntPreferenceChangesTheCardOnReturn() {
        robot.preferences.lastLearntPerek = LAST_LEARNT_PEREK
        label("הפרק היומי")
        label("פותחים היום")

        robot.resource(HOME_PREFERENCES).click()
        robot.resource("SettingsPerekRow").click()
        robot.resource("PerekLastLearntOption").click()
        robot.resource("TopBarHomeButton").click()

        label("הפרק האחרון שלמדתי")
        label("המשך לימוד ←")
        assertFalse(device.hasObject(By.text("פותחים היום")))
        assertFalse(device.hasObject(By.text("הפרק היומי")))
    }

    /** AC-8: Packs returns to the overview, and a fresh preferences entry starts there. */
    @Test
    fun packsCategoryBackRestoresOverviewForPreferencesReentry() {
        robot.resource(HOME_PREFERENCES).click()
        robot.resource(SETTINGS_OVERVIEW)
        robot.resource("SettingsPacksRow").click()
        robot.resource(SETTINGS_CATEGORY)

        device.pressBack()

        robot.resource(SETTINGS_OVERVIEW)
        assertFalse(device.hasObject(robot.res(SETTINGS_CATEGORY)))
        robot.resource("TopBarHomeButton").click()
        robot.resource("HomeScrollView")
        robot.resource(HOME_PREFERENCES).click()
        robot.resource(SETTINGS_OVERVIEW)
        assertFalse(device.hasObject(robot.res(SETTINGS_CATEGORY)))
    }

    /** The masora tile exists only while enabled; otherwise Tanahpedia spans its row. */
    @Test
    fun masoraPreferenceReflowsTheGrid() {
        val spanning = robot.scrollTo("HomeTanahpedia").visibleBounds.width()
        assertNull(robot.findByScrolling("HomeMasora"))

        robot.enableMasora()

        val masoraTile = robot.scrollTo("HomeMasora").visibleBounds
        val tanahpedia = robot.resource("HomeTanahpedia").visibleBounds
        assertEquals(masoraTile.top, tanahpedia.top)
        assertTrue("Tanahpedia still spans the row", tanahpedia.width() < spanning * 2 / 3)
    }

    /** Typing right after the tap on the fake field filters, with no tap on the real input. */
    @Test
    fun searchFieldOpensTheHostReadyForTyping() {
        robot.resource("HomeGlobalSearch").click()
        assertTrue(robot.shows(By.res(SearchAutomation.INPUT).focused(true)))
        val idle = checkNotNull(device.findObject(By.res(SearchAutomation.STATUS))).text

        device.executeShellCommand("input text 7")

        assertTrue(robot.shows(By.res(SearchAutomation.INPUT).text("7")))
        assertTrue("Results did not follow the typing", robot.hides(By.res(SearchAutomation.STATUS).text(idle)))
    }

    /** An unresolved card offers no tap target. */
    @Test
    fun loadingCardIgnoresTaps() {
        val opened = AtomicInteger()
        showCard { FeaturedCard(FeaturedCardUiState.Loading, { opened.incrementAndGet() }, {}) }

        val card = robot.resource("HomeDailyPerek")
        assertFalse(card.isClickable)
        card.click()
        device.waitForIdle()

        assertEquals(0, opened.get())
    }

    /** An unreadable content store shows retry; retrying after it heals resolves the card. */
    @Test
    fun failedLoadOffersRetryThatRecovers() {
        val context = instrumentation.targetContext
        val storage = BreakableStorage(context)
        val state = ShellState(AndroidPreferenceKeyValueStore(context))
        state.preferences = robot.preferences
        val executor = Executors.newSingleThreadExecutor()
        val binder = FeaturedCardBinder(storage, state, Handler(Looper.getMainLooper()), executor) {}
        try {
            showCard { FeaturedCard(state.featuredCard, {}, binder::retry) }
            instrumentation.runOnMainSync { binder.retry() }
            label("לא ניתן לטעון את הפרק כרגע")

            storage.broken = false
            label("ניסיון נוסף").click()

            label("לפרק של היום ←")
            assertFalse(device.hasObject(By.text("ניסיון נוסף")))
        } finally {
            instrumentation.runOnMainSync { binder.close() }
            executor.shutdown()
        }
    }

    private fun label(text: String): UiObject2 =
        checkNotNull(device.wait(Until.findObject(By.text(text)), TIMEOUT_MS)) { "Missing text $text" }

    private fun showCard(card: @Composable () -> Unit) {
        val activity = checkNotNull(instrumentation.resumedActivity()) as ComponentActivity
        instrumentation.runOnMainSync {
            activity.setContent {
                BibleOnSiteTheme {
                    Box(Modifier.fillMaxSize().safeDrawingPadding().semantics { testTagsAsResourceId = true }) {
                        card()
                    }
                }
            }
        }
        assertTrue(robot.hides(robot.res("HomeScrollView")))
    }

    /** Serves an unusable files directory until [broken] is cleared. */
    private class BreakableStorage(base: Context) : ContextWrapper(base) {
        @Volatile
        var broken = true

        override fun getApplicationContext(): Context = this

        override fun getFilesDir(): File =
            if (broken) File("/dev/null/unavailable") else baseContext.applicationContext.filesDir
    }

    private companion object {
        const val HOME_PREFERENCES = "HomePreferences"
        const val SETTINGS_OVERVIEW = "SettingsOverview"
        const val SETTINGS_CATEGORY = "SettingsCategory"
        const val LAST_LEARNT_PEREK = 5
        const val TIMEOUT_MS = 5_000L
    }
}
