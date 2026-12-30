package com.tanah.daily929.dev

import android.app.Instrumentation
import android.content.Intent
import android.graphics.Rect
import android.net.Uri
import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.ScrollView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import com.tanah.daily929.dev.reader.ui.PerekReaderController
import com.tanah.daily929.dev.reader.ui.ReaderLandingTarget
import com.tanah.daily929.dev.reader.ui.perushim.FocusedPasukOverlayView
import io.github.doradsoft.flipbook.FlipBook
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.FixMethodOrder
import org.junit.Test
import org.junit.runner.RunWith
import org.junit.runners.MethodSorters

/**
 * Device-only migration-contract checks: exact resource-id projection,
 * gesture chrome, and the real packaged notes payload lifecycle. Host tests
 * own the pure policy/database edges; these tests intentionally cover only
 * Android accessibility, activity, and UI behavior that cannot run on the JVM.
 */
@RunWith(AndroidJUnit4::class)
@FixMethodOrder(MethodSorters.NAME_ASCENDING)
class ReaderPerushimUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)
    private val ui = ReaderUiPrimitives(device, AUTOMATION_PACKAGE)
    private val perushim = PerushimSelectorUi()
    private val visiblePasukProbe = VisiblePasukProbe()
    private val targetContext = instrumentation.targetContext
    private val targetPackage = targetContext.packageName

    /**
     * Starts the product shell lane at a deterministic deep link. The Gradle connected-test lane
     * clears prior target-app user data before instrumentation; doing so inside the test process
     * would kill instrumentation itself on modern Android.
     */
    @Before
    fun launchReader() {
        assumeTrue(
            "The product-shell UiAutomator contract runs on internal/production lanes",
            targetPackage.endsWith(".internal") || targetPackage.endsWith(".production"),
        )
        val launch = Intent(Intent.ACTION_VIEW, Uri.parse("https://xn--febl3a.co.il/929/11"))
            .setPackage(targetPackage)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        targetContext.startActivity(launch)
        assertTrue("reader surface did not open", ui.waitForResource(ID_READER_SURFACE, STARTUP_TIMEOUT_MS))
        assertTrue("scripture did not load", ui.waitForResource(ID_PASUK_TEXT, CONTENT_TIMEOUT_MS))
    }

    /** Exact migrated ids stay production-spelled even in a lane-suffixed validation package. */
    @Test
    fun aReaderSelectionAndEmptyPerushimSheetUseExactAutomationContract() {
        for (automationId in listOf(
            "PerekSource",
            "PerekReadingColumn",
            "PasukimCollection",
            ID_PASUK_TEXT,
            "ReaderMenuButton",
            ID_READER_BOTTOM_BAR,
            "NextPerekButton",
            "TodayButton",
            "PrevPerekButton",
            ID_FULLSCREEN,
            "ReadingProgressLayer",
            "ReadingProgressBar",
        )) {
            ui.assertHasResource(automationId)
        }

        ui.objectForResource(ID_FULLSCREEN).click()
        assertTrue(
            "exit fullscreen affordance did not appear",
            ui.waitForResource(ID_EXIT_FULLSCREEN, INTERACTION_TIMEOUT_MS),
        )
        assertTrue(
            "reader bottom chrome remained visible in fullscreen",
            ui.waitUntilGone(ID_READER_BOTTOM_BAR, INTERACTION_TIMEOUT_MS),
        )
        ui.objectForResource(ID_EXIT_FULLSCREEN).click()
        assertTrue(
            "fullscreen did not exit through the floating affordance",
            ui.waitUntilGone(ID_EXIT_FULLSCREEN, INTERACTION_TIMEOUT_MS),
        )
        assertTrue(
            "reader bottom chrome did not return after fullscreen",
            ui.waitForResource(ID_READER_BOTTOM_BAR, INTERACTION_TIMEOUT_MS),
        )

        ui.objectForResource(ID_PASUK_TEXT).longClick()
        assertTrue("selection bar did not open", ui.waitForResource(ID_SELECTION_BAR, INTERACTION_TIMEOUT_MS))
        for (automationId in listOf(
            ID_SELECTION_BACK,
            "SelectionCountLabel",
            "SelectionCopyButton",
            "SelectionShareButton",
        )) {
            ui.assertHasResource(automationId)
        }
        ui.objectForResource(ID_SELECTION_BACK).click()
        assertTrue("selection bar did not close", ui.waitUntilGone(ID_SELECTION_BAR, INTERACTION_TIMEOUT_MS))

        perushim.open()
        assertTrue("empty state is missing", ui.hasResource("PerushimEmptyState"))
        assertTrue("settings affordance is missing", ui.hasResource(ID_GO_TO_SETTINGS))
        assertTrue("diagnostics affordance is missing", ui.hasResource("ExportPerushimLogsButton"))
    }

    /** The sheet affordance reaches preferences, auto-starts the offline payload flow, and settles as installed. */
    @Test
    fun bDownloadAffordanceMaterializesTheBundledNotesPack() {
        perushim.open()
        perushim.expandCompactSheet()
        ui.objectForResource(ID_GO_TO_SETTINGS).click()

        assertTrue(
            "the one-shot download request did not reach preferences",
            ui.waitForResource(ID_CANCEL_DOWNLOAD, INTERACTION_TIMEOUT_MS) ||
                ui.waitForResource(ID_REMOVE_PACK, INSTALL_TIMEOUT_MS),
        )
        assertTrue(
            "the bundled notes pack did not finish validation/materialization",
            ui.waitForResource(ID_REMOVE_PACK, INSTALL_TIMEOUT_MS),
        )
        assertTrue(
            "cancel remained visible after successful install",
            ui.waitUntilGone(ID_CANCEL_DOWNLOAD, INTERACTION_TIMEOUT_MS),
        )
    }

    /** Installed rows, inline commentary, commentary progress, and the focused pasuk keep the exact migration ids. */
    @Test
    fun cInstalledPerushimRowsInlineAndFocusedPasukUseExactAutomationContract() {
        perushim.assertUncheckedFocusedPasukContract()

        perushim.selectFirst()
        assertTrue(
            "commentary reading progress is missing",
            ui.waitForResource("PerushReadingProgressBar", INTERACTION_TIMEOUT_MS),
        )

        val pasukBounds = ui.objectForResource(ID_PASUK_TEXT).visibleBounds
        ReaderTaps(instrumentation).doubleTapAt(pasukBounds.centerX(), pasukBounds.centerY())
        assertTrue(
            "focused pasuk overlay did not open after a true double tap at $pasukBounds " +
                "on ${device.displayWidth}x${device.displayHeight}",
            ui.waitForResource(ID_FOCUSED_PASUK, INTERACTION_TIMEOUT_MS),
        )
        for (automationId in listOf(
            "FocusedPerushimCollection",
            "FocusedPasukText",
        )) {
            ui.assertHasResource(automationId)
        }
        assertTrue(
            "focused pasuk commentary did not render",
            ui.waitForResource("FocusedPerushName", CONTENT_TIMEOUT_MS),
        )
        assertTrue(
            "the underlying scripture carousel remained accessibility-visible behind the focused overlay",
            ui.waitUntilGone(ID_PASUK_TEXT, INTERACTION_TIMEOUT_MS),
        )
        val surface = checkNotNull(instrumentation.awaitReaderSurface(CONTENT_TIMEOUT_MS))
        assertFocusedPasukPageScrolling(
            instrumentation, device, surface.perushimChrome.focusedPasuk.overlay, INTERACTION_TIMEOUT_MS,
        )
        instrumentation.runOnMainSync {
            assertEquals("page keys turned the perek behind the focused pasuk", START_PEREK, surface.displayedPerekId)
        }
        device.pressBack()
        assertTrue(
            "focused pasuk overlay did not close through Back",
            ui.waitUntilGone(ID_FOCUSED_PASUK, INTERACTION_TIMEOUT_MS),
        )
        assertTrue(
            "scripture carousel did not return to accessibility after the focused overlay closed",
            ui.waitForResource(ID_PASUK_TEXT, INTERACTION_TIMEOUT_MS),
        )
    }

    /** Same- and cross-perek landings wait for lazy inline heights and preserve the live reader session. */
    @Test
    fun dSelectedInlineCommentaryLandsDeepLinkedPesukimAtViewportTop() {
        if (!ui.hasResource(ID_INLINE_PERUSH_NAME)) {
            perushim.open()
            assertTrue(
                "populated perushim sheet did not open for the landing retarget",
                ui.waitForResource("PerushNameSearch", CONTENT_TIMEOUT_MS),
            )
            perushim.selectFirst()
        }

        val retarget = Intent(Intent.ACTION_VIEW, Uri.parse("https://xn--febl3a.co.il/929/11#pasuk-20"))
            .setPackage(targetPackage)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        targetContext.startActivity(retarget)

        val samePerekLanded = visiblePasukProbe.waitForTopVisiblePrefix(
            DEEP_LINKED_PASUK_20_PREFIX,
            CONTENT_TIMEOUT_MS,
        )
        assertTrue(
            "the same-perek deep-linked pasuk did not land at the viewport top after inline commentary settled; " +
                visiblePasukProbe.description(),
            samePerekLanded,
        )
        assertTrue(
            "inline commentary did not survive the same-perek live-reader retarget",
            ui.waitForResource(ID_INLINE_PERUSH_NAME, INTERACTION_TIMEOUT_MS),
        )

        val crossPerekRetarget = Intent(Intent.ACTION_VIEW, Uri.parse("https://xn--febl3a.co.il/929/12#pasuk-10"))
            .setPackage(targetPackage)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        targetContext.startActivity(crossPerekRetarget)

        val crossPerekLanded = visiblePasukProbe.waitForTopVisiblePrefix(
            DEEP_LINKED_PASUK_10_PREFIX,
            CONTENT_TIMEOUT_MS,
        )
        assertTrue(
            "the cross-perek deep-linked pasuk did not land at the viewport top after inline commentary settled; " +
                visiblePasukProbe.description(),
            crossPerekLanded,
        )
        assertTrue(
            "inline commentary did not survive the cross-perek live-reader retarget",
            ui.waitForResource(ID_INLINE_PERUSH_NAME, INTERACTION_TIMEOUT_MS),
        )
    }

    /** Horizontal keys retarget the live reader in Hebrew reading order. */
    @Test
    fun eHardwarePageKeysRetargetTheReader() {
        assertTrue(
            device.wait(
                Until.hasObject(By.res(AUTOMATION_PACKAGE, ID_PEREK_SOURCE).text("בראשית יא")),
                CONTENT_TIMEOUT_MS,
            ),
        )
        ui.objectForResource(ID_PASUK_TEXT).click()
        for ((key, expectedTitle) in listOf(
            KeyEvent.KEYCODE_DPAD_LEFT to "בראשית יב",
            KeyEvent.KEYCODE_DPAD_RIGHT to "בראשית יא",
        )) {
            assertTrue("could not inject key $key", device.pressKeyCode(key))
            assertTrue(
                "key $key did not open $expectedTitle",
                device.wait(
                    Until.hasObject(By.res(AUTOMATION_PACKAGE, ID_PEREK_SOURCE).text(expectedTitle)),
                    CONTENT_TIMEOUT_MS,
                ),
            )
        }
    }

    /** Arrow Down scrolls the committed scripture; Page Down/Up navigate from scripture focus. */
    @Test
    fun fKeyboardScrollAndPageTurnsUseTheVisiblePerek() {
        val pages = ScripturePages()
        val previous = pages.awaitVisibleScroll(START_PEREK)
        var focused = false
        instrumentation.runOnMainSync {
            previous.requestFocusFromTouch()
            focused = previous.isFocused
        }
        assertTrue("the starting scripture ScrollView did not take focus", focused)

        assertTrue("could not inject Left", device.pressKeyCode(KeyEvent.KEYCODE_DPAD_LEFT))
        val visible = pages.awaitVisibleScroll(NEXT_PEREK)
        val before = pages.offsets(previous, visible)
        assertTrue("the previous perek must remain attached to reproduce stale focus", before.previousAttached)
        assertTrue("could not inject Down", device.pressKeyCode(KeyEvent.KEYCODE_DPAD_DOWN))
        val after = pages.awaitMovement(previous, visible, before)
        assertTrue("the previous perek was detached during vertical scrolling", after.previousAttached)
        assertEquals("Down scrolled the hidden perek", before.previous, after.previous)
        assertTrue("Down did not scroll the visible perek", after.visible > before.visible)

        for ((key, source, target) in listOf(
            Triple(KeyEvent.KEYCODE_PAGE_DOWN, NEXT_PEREK, NEXT_PEREK + 1),
            Triple(KeyEvent.KEYCODE_PAGE_UP, NEXT_PEREK + 1, NEXT_PEREK),
        )) {
            val scroll = pages.awaitVisibleScroll(source)
            instrumentation.runOnMainSync {
                assertTrue("scripture in perek $source did not take focus", scroll.requestFocusFromTouch())
            }
            assertTrue("could not inject page key $key in scripture", device.pressKeyCode(key))
            pages.awaitVisibleScroll(target)
        }
    }

    /** Exact commentary landings expose inline rows even when the chapter is in the continuous tikkun flow. */
    @Test
    fun gExactPerushLandingLeavesTikkunFlow() {
        val surface = instrumentation.awaitReaderSurface(CONTENT_TIMEOUT_MS)
            ?: error(SURFACE_MISSING)
        instrumentation.runOnMainSync {
            if (!surface.controller.modes.tikkunKorimEnabled) {
                surface.controller.modes.toggleTikkunKorim()
            }
        }
        assertTrue("the continuous tikkun flow did not render", ui.waitForResource("TikkunText", CONTENT_TIMEOUT_MS))

        instrumentation.runOnMainSync {
            surface.openLandingOnCurrentPage(
                ReaderLandingTarget.Perush(
                    pasukNumber = 1,
                    perushId = 1,
                    noteText = "landing-mode-probe",
                    noteIdx = 0,
                    searchPhrase = "landing-mode-probe",
                ),
            )
        }

        assertTrue(
            "an exact perush landing did not leave the continuous tikkun flow",
            ui.waitUntilGone("TikkunText", INTERACTION_TIMEOUT_MS),
        )
        assertTrue(
            "pesukim rows did not return for the exact perush landing",
            ui.waitForResource(ID_PASUK_TEXT, INTERACTION_TIMEOUT_MS),
        )
    }

    /** Clearing or replacing a same-perek landing retires the frame generation a new target must never observe. */
    @Test
    fun hSamePerekLandingReplacementRetiresStaleVerification() {
        val surface = instrumentation.awaitReaderSurface(CONTENT_TIMEOUT_MS)
            ?: error(SURFACE_MISSING)
        var navigationRetired = false
        var replacementRetired = false
        instrumentation.runOnMainSync {
            val page = surface.carousel.currentPage() as? PerekPageContentView
                ?: error("the current perek page did not attach")
            page.pasukLanding.scrollAfterLayout(ReaderLandingTarget.Pasuk(1))
            val navigationProbeStarted = page.landingVerificationActive
            surface.openLandingAt(START_PEREK, null)
            navigationRetired = navigationProbeStarted && !page.landingVerificationActive

            page.pasukLanding.scrollAfterLayout(ReaderLandingTarget.Pasuk(1))
            val replacementProbeStarted = page.landingVerificationActive
            surface.openLandingOnCurrentPage(ReaderLandingTarget.Pasuk(2))
            replacementRetired = replacementProbeStarted && !page.landingVerificationActive
        }

        assertTrue(
            "same-perek navigation did not retire the active landing-verification generation",
            navigationRetired,
        )
        assertTrue(
            "a same-perek replacement did not retire the active landing-verification generation",
            replacementRetired,
        )

        var published: PasukViewportAnchor? = null
        var landing = false
        // A restored שניים מקרא copy the reader no longer renders must not be saved again.
        instrumentation.runOnMainSync {
            surface.onPasukPositionChanged = { _, anchor -> published = anchor }
            surface.openLandingOnCurrentPage(ReaderLandingTarget.Pasuk(2, 0, 1))
        }
        val deadline = SystemClock.uptimeMillis() + CONTENT_TIMEOUT_MS
        var completed = false
        while (!completed && SystemClock.uptimeMillis() < deadline) {
            SystemClock.sleep(VISIBLE_POLL_MS)
            instrumentation.runOnMainSync {
                val page = surface.carousel.currentPage() as? PerekPageContentView
                val active = page?.landingVerificationActive == true
                completed = landing && !active
                landing = landing || active
            }
        }

        assertTrue("the landing did not complete", completed)
        instrumentation.runOnMainSync {
            assertEquals(2, published?.pasukNum)
            assertEquals(0, published?.copyIndex)
        }
    }

    /** Escape dismisses focused reading before exiting the fullscreen beneath it. */
    @Test
    fun hEscapeClosesFocusedPasukBeforeExitingFullscreen() {
        ui.objectForResource(ID_FULLSCREEN).click()
        assertTrue(ui.waitForResource(ID_EXIT_FULLSCREEN, INTERACTION_TIMEOUT_MS))
        val surface = checkNotNull(instrumentation.awaitReaderSurface(CONTENT_TIMEOUT_MS))
        instrumentation.runOnMainSync {
            val loaded = surface.controller.loads.loadState(surface.displayedPerekId)
            val pasuk = (loaded as PerekReaderController.LoadState.Loaded).payload.pesukim.first()
            surface.perushimChrome.focusedPasuk.open(pasuk, playPreview = false)
        }
        assertTrue(ui.waitForResource(ID_FOCUSED_PASUK, INTERACTION_TIMEOUT_MS))
        assertTrue(device.pressKeyCode(KeyEvent.KEYCODE_ESCAPE))
        assertTrue(
            "the first Escape did not close the focused pasuk",
            ui.waitUntilGone(ID_FOCUSED_PASUK, INTERACTION_TIMEOUT_MS),
        )
        assertTrue(
            "the first Escape also exited fullscreen",
            ui.waitForResource(ID_EXIT_FULLSCREEN, INTERACTION_TIMEOUT_MS),
        )
        assertTrue(device.pressKeyCode(KeyEvent.KEYCODE_ESCAPE))
        assertTrue(ui.waitUntilGone(ID_EXIT_FULLSCREEN, INTERACTION_TIMEOUT_MS))
    }

    private inner class PerushimSelectorUi {
        /** Asserts populated selector ids, then proves focused reading ignores the empty inline selection. */
        fun assertUncheckedFocusedPasukContract() {
            open()
            assertTrue(
                "populated perushim sheet did not open",
                ui.waitForResource("PerushNameSearch", CONTENT_TIMEOUT_MS),
            )
            for (automationId in listOf(
                "InlineCommentaryLimitMessage",
                "PerushimSelectionStatus",
                "PerushCheckBox",
                "PerushReadingTimeBadge",
            )) {
                ui.assertHasResource(automationId)
            }

            if (!ui.hasResource(ID_COMPANION_PANE)) {
                ui.objectForResource(ID_PERUSHIM_CHEVRON).click()
                assertTrue(
                    "perushim sheet did not close before the unchecked focused-pasuk proof",
                    ui.waitUntilGone(ID_SHEET_VIEWPORT, INTERACTION_TIMEOUT_MS),
                )
            }
            val surface = checkNotNull(instrumentation.awaitReaderSurface(CONTENT_TIMEOUT_MS))
            var expectedDisplays = 0
            instrumentation.runOnMainSync {
                val loaded = surface.controller.loads.loadState(surface.displayedPerekId)
                val pasuk = (loaded as PerekReaderController.LoadState.Loaded).payload.pesukim.first()
                expectedDisplays = surface.perushimFeature.currentSnapshot.allDisplaysForPasuk(pasuk.pasukNum).size
                assertTrue(
                    "the unchecked-state proof accidentally started with inline perushim checked",
                    surface.perushimFeature.currentSnapshot.checkedPerushim.isEmpty(),
                )
                surface.perushimChrome.focusedPasuk.open(pasuk, playPreview = false)
            }
            assertTrue(
                "unchecked focused pasuk overlay did not open",
                ui.waitForResource(ID_FOCUSED_PASUK, INTERACTION_TIMEOUT_MS),
            )
            assertTrue(
                "unchecked focused commentary rows did not render",
                ui.waitForResource("FocusedPerushName", INTERACTION_TIMEOUT_MS),
            )
            instrumentation.runOnMainSync {
                val overlay = surface.perushimChrome.focusedPasuk.overlay
                assertTrue("no unchecked focused commentary displays were expected", expectedDisplays > 0)
                assertEquals(
                    "the focused pasuk filtered commentaries by the unchecked inline selection",
                    expectedDisplays,
                    countFocusedPerushNames(overlay),
                )
                surface.perushimChrome.focusedPasuk.close()
            }
            assertTrue(
                "the unchecked focused pasuk overlay did not close",
                ui.waitUntilGone(ID_FOCUSED_PASUK, INTERACTION_TIMEOUT_MS),
            )
            open()
        }

        fun open() {
            if (ui.hasResource(ID_COMPANION_PANE)) {
                assertTrue("compact chevron was shown alongside the companion", !ui.hasResource(ID_PERUSHIM_CHEVRON))
                if (ui.hasResource(ID_COMPANION_READING)) {
                    ui.objectForResource(ID_COMPANION_TOGGLE).click()
                }
            } else {
                ui.assertHasResource(ID_PERUSHIM_CHEVRON)
                ui.objectForResource(ID_PERUSHIM_CHEVRON).click()
            }
            assertTrue("perushim selector did not open", ui.waitForResource(ID_SHEET_VIEWPORT, INTERACTION_TIMEOUT_MS))
        }

        fun expandCompactSheet() {
            if (!ui.hasResource(ID_COMPANION_PANE)) {
                val handle = ui.objectForResource(ID_DRAG_HANDLE).visibleBounds
                val x = handle.centerX()
                assertTrue(device.swipe(x, handle.centerY(), x, handle.centerY() / 2, SHEET_SWIPE_STEPS))
                awaitSettledSheet()
            }
        }

        /** A tap aimed while the sheet is still settling can land on a neighboring button. */
        private fun awaitSettledSheet() {
            val deadline = SystemClock.uptimeMillis() + INTERACTION_TIMEOUT_MS
            var previous: Rect? = null
            var current = ui.objectForResource(ID_DRAG_HANDLE).visibleBounds
            while (current != previous) {
                assertTrue("perushim sheet did not settle", SystemClock.uptimeMillis() < deadline)
                SystemClock.sleep(VISIBLE_POLL_MS)
                previous = current
                current = ui.objectForResource(ID_DRAG_HANDLE).visibleBounds
            }
        }

        fun selectFirst() {
            expandCompactSheet()
            val checkbox = ui.objectForResource(ID_PERUSH_CHECKBOX)
            if (!checkbox.isChecked) {
                checkbox.click()
            }
            if (ui.hasResource(ID_COMPANION_PANE)) {
                assertTrue(
                    "companion toggle is missing",
                    ui.waitForResource(ID_COMPANION_TOGGLE, INTERACTION_TIMEOUT_MS),
                )
                ui.objectForResource(ID_COMPANION_TOGGLE).click()
                assertTrue(
                    "docked commentary did not render after selection",
                    ui.waitForResource(ID_COMPANION_READING, CONTENT_TIMEOUT_MS),
                )
            } else {
                ui.objectForResource(ID_PERUSHIM_CHEVRON).click()
                assertTrue(
                    "perushim sheet did not close after selection",
                    ui.waitUntilGone(ID_SHEET_VIEWPORT, INTERACTION_TIMEOUT_MS),
                )
            }
            assertTrue(
                "inline commentary did not render after selection",
                ui.waitForResource(ID_INLINE_PERUSH_NAME, CONTENT_TIMEOUT_MS),
            )
        }
    }

    /** UiAutomator probe for rows visible beneath the floating title chrome. */
    private inner class VisiblePasukProbe {
        /** Describes the currently visible pasuk rows for landing-failure evidence. */
        fun description(): String {
            val rows = device.findObjects(By.res(AUTOMATION_PACKAGE, ID_PASUK_TEXT))
                .filter { it.visibleBounds.width() > 0 && it.visibleBounds.height() > 0 }
                .sortedBy { it.visibleBounds.top }
            if (rows.isEmpty()) {
                return "no visible pasuk rows"
            }
            return rows.take(VISIBLE_ROW_DIAGNOSTIC_LIMIT).joinToString(
                prefix = "visible rows top-to-bottom: ",
                separator = "; ",
            ) { row ->
                "${row.visibleBounds.toShortString()}:${row.text?.take(VISIBLE_TEXT_DIAGNOSTIC_CHARS).orEmpty()}"
            }
        }

        /** Waits until [prefix] owns the first row visible beneath the floating title chrome. */
        fun waitForTopVisiblePrefix(prefix: String, timeoutMs: Long): Boolean {
            val deadline = SystemClock.uptimeMillis() + timeoutMs
            while (SystemClock.uptimeMillis() < deadline) {
                val chromeBottom = device.findObject(By.res(AUTOMATION_PACKAGE, ID_PEREK_SOURCE))
                    ?.visibleBounds?.bottom ?: 0
                val visibleRows = device.findObjects(By.res(AUTOMATION_PACKAGE, ID_PASUK_TEXT))
                    .filter { it.visibleBounds.width() > 0 && it.visibleBounds.height() > 0 }
                    .filter { it.visibleBounds.bottom > chromeBottom }
                val target = visibleRows.firstOrNull { it.text?.startsWith(prefix) == true }
                val topmost = visibleRows.minByOrNull { it.visibleBounds.top }
                if (target != null && topmost != null && target.visibleBounds.top == topmost.visibleBounds.top) {
                    return true
                }
                SystemClock.sleep(VISIBLE_POLL_MS)
            }
            return false
        }
    }

    private data class ScrollOffsets(val previous: Int, val visible: Int, val previousAttached: Boolean)

    /** Observe both attached pages on the UI thread without touching or refocusing the new one. */
    private inner class ScripturePages {
        /** Wait for the committed page, its rows and a viewport that can scroll down. */
        fun awaitVisibleScroll(perekId: Int): ScrollView {
            val deadline = SystemClock.uptimeMillis() + CONTENT_TIMEOUT_MS
            var scroll: ScrollView? = null
            while (SystemClock.uptimeMillis() < deadline) {
                instrumentation.runOnMainSync { scroll = visibleScroll(perekId) }
                scroll?.let { return it }
                SystemClock.sleep(VISIBLE_POLL_MS)
            }
            error("perek $perekId did not become visible and scrollable")
        }

        private fun visibleScroll(perekId: Int): ScrollView? {
            val activity = ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED)
                .singleOrNull()
            // Adjacent pages share resource IDs. Resolve the committed page before looking up its scroll view.
            val book = activity?.findViewById<PerekPageContentView>(R.id.PerekReadingColumn)?.parent as? FlipBook
            val page = book?.currentPage() as? PerekPageContentView
            if (page == null || page.perekId != perekId || page.findViewById<View>(R.id.PasukText) == null) return null
            return page.findViewById<ScrollView>(R.id.PasukimCollection)?.takeIf {
                it.getGlobalVisibleRect(Rect()) && it.canScrollVertically(1)
            }
        }

        /** Read both offsets in a single frame. */
        fun offsets(previous: ScrollView, visible: ScrollView): ScrollOffsets {
            lateinit var result: ScrollOffsets
            instrumentation.runOnMainSync {
                result = ScrollOffsets(previous.scrollY, visible.scrollY, previous.isAttachedToWindow)
            }
            return result
        }

        /** Give the platform's smooth key scroll time to start on either page. */
        fun awaitMovement(previous: ScrollView, visible: ScrollView, before: ScrollOffsets): ScrollOffsets {
            val deadline = SystemClock.uptimeMillis() + INTERACTION_TIMEOUT_MS
            var after = offsets(previous, visible)
            while (after == before && SystemClock.uptimeMillis() < deadline) {
                SystemClock.sleep(VISIBLE_POLL_MS)
                after = offsets(previous, visible)
            }
            return after
        }
    }

    private companion object {
        private const val AUTOMATION_PACKAGE = "com.tanah.daily929"
        private const val ID_READER_SURFACE = "PerekReaderSurface"
        private const val SURFACE_MISSING = "the native reader surface did not attach"
        private const val ID_PEREK_SOURCE = "PerekSource"
        private const val ID_PASUK_TEXT = "PasukText"
        private const val ID_INLINE_PERUSH_NAME = "InlinePerushName"
        private const val ID_PERUSHIM_CHEVRON = "PerushimChevronButton"
        private const val ID_READER_BOTTOM_BAR = "ReaderBottomBarSurface"
        private const val ID_FULLSCREEN = "FullScreenButton"
        private const val ID_FOCUSED_PASUK = "FocusedPasukOverlay"
        private const val ID_EXIT_FULLSCREEN = "ExitFullScreenButton"
        private const val ID_SELECTION_BAR = "SelectionBar"
        private const val ID_SELECTION_BACK = "SelectionBackButton"
        private const val ID_SHEET_VIEWPORT = "PerushimContentViewport"
        private const val ID_DRAG_HANDLE = "PerushimDragHandle"
        private const val ID_GO_TO_SETTINGS = "GoToPerushimSettingsButton"
        private const val ID_CANCEL_DOWNLOAD = "CancelPerushimDownloadButton"
        private const val ID_REMOVE_PACK = "RemovePerushimButton"
        private const val STARTUP_TIMEOUT_MS = 30_000L
        private const val CONTENT_TIMEOUT_MS = 20_000L
        private const val INTERACTION_TIMEOUT_MS = 5_000L
        private const val INSTALL_TIMEOUT_MS = 90_000L
        private const val START_PEREK = 11
        private const val NEXT_PEREK = 12
        private const val VISIBLE_POLL_MS = 100L
        private const val SHEET_SWIPE_STEPS = 24
        private const val VISIBLE_ROW_DIAGNOSTIC_LIMIT = 8
        private const val VISIBLE_TEXT_DIAGNOSTIC_CHARS = 32
        private const val DEEP_LINKED_PASUK_20_PREFIX = "כ "
        private const val DEEP_LINKED_PASUK_10_PREFIX = "י "
    }
}

private fun countFocusedPerushNames(view: View): Int {
    val own = if (view.id == R.id.FocusedPerushName) 1 else 0
    val children = if (view is ViewGroup) {
        (0 until view.childCount).sumOf { countFocusedPerushNames(view.getChildAt(it)) }
    } else {
        0
    }
    return own + children
}

private fun assertFocusedPasukPageScrolling(
    instrumentation: Instrumentation,
    device: UiDevice,
    overlay: FocusedPasukOverlayView,
    timeoutMs: Long,
) {
    for ((key, atTop) in listOf(KeyEvent.KEYCODE_PAGE_DOWN to false, KeyEvent.KEYCODE_PAGE_UP to true)) {
        instrumentation.runOnMainSync {
            assertTrue(
                "the focused pasuk is not scrollable in the requested direction",
                overlay.canScrollVertically(if (atTop) -1 else 1),
            )
            val descendantFocusability = overlay.descendantFocusability
            overlay.descendantFocusability = ViewGroup.FOCUS_BEFORE_DESCENDANTS
            try {
                overlay.requestFocusFromTouch()
            } finally {
                overlay.descendantFocusability = descendantFocusability
            }
            assertTrue("keyboard focus did not land on the scroll pane itself", overlay.isFocused)
        }
        assertTrue("could not inject page key $key in focused pasuk", device.pressKeyCode(key))
        assertTrue(
            "key $key did not scroll the focused pasuk",
            device.wait({
                var reachedTop = false
                instrumentation.runOnMainSync { reachedTop = overlay.scrollY == 0 }
                reachedTop == atTop
            }, timeoutMs),
        )
    }
}

/** Native touch event injection for the reader's double-tap gesture. */
private class ReaderTaps(private val instrumentation: Instrumentation) {
    /**
     * Injects two tight native taps. UiDevice.click gestures are too far apart for Android's
     * double-tap window, while back-to-back injected taps are rejected by the platform's
     * minimum first-up-to-second-down double-tap interval.
     */
    fun doubleTapAt(x: Int, y: Int) {
        repeat(DOUBLE_TAP_COUNT) { index ->
            val downTime = SystemClock.uptimeMillis()
            injectTapEvent(downTime, downTime, MotionEvent.ACTION_DOWN, x, y)
            injectTapEvent(downTime, SystemClock.uptimeMillis(), MotionEvent.ACTION_UP, x, y)
            if (index + 1 < DOUBLE_TAP_COUNT) {
                SystemClock.sleep(DOUBLE_TAP_UP_TO_DOWN_GAP_MS)
            }
        }
    }

    private fun injectTapEvent(downTime: Long, eventTime: Long, action: Int, x: Int, y: Int) {
        val pointerProperties = arrayOf(
            MotionEvent.PointerProperties().apply {
                id = 0
                toolType = MotionEvent.TOOL_TYPE_FINGER
            },
        )
        val pointerCoords = arrayOf(
            MotionEvent.PointerCoords().apply {
                this.x = x.toFloat()
                this.y = y.toFloat()
                pressure = 1f
                size = 1f
            },
        )
        val event = MotionEvent.obtain(
            downTime,
            eventTime,
            action,
            1,
            pointerProperties,
            pointerCoords,
            0,
            0,
            1f,
            1f,
            0,
            0,
            InputDevice.SOURCE_TOUCHSCREEN,
            0,
        )
        try {
            instrumentation.uiAutomation.injectInputEvent(event, true)
        } finally {
            event.recycle()
        }
    }

    private companion object {
        private const val DOUBLE_TAP_COUNT = 2
        private const val DOUBLE_TAP_UP_TO_DOWN_GAP_MS = 60L
    }
}

/** Small resource-id primitive set kept outside the JUnit fixture so the test class remains focused. */
private class ReaderUiPrimitives(
    private val device: UiDevice,
    private val automationPackage: String,
) {
    fun assertHasResource(name: String) {
        assertTrue("$name is missing", hasResource(name))
    }

    fun hasResource(name: String): Boolean =
        device.hasObject(By.res(automationPackage, name))

    fun objectForResource(name: String) =
        device.findObject(By.res(automationPackage, name))

    fun waitForResource(name: String, timeoutMs: Long): Boolean =
        device.wait(Until.hasObject(By.res(automationPackage, name)), timeoutMs)

    fun waitUntilGone(name: String, timeoutMs: Long): Boolean =
        device.wait(Until.gone(By.res(automationPackage, name)), timeoutMs)
}
