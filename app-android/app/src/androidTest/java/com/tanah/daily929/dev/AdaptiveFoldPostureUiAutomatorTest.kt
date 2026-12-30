package com.tanah.daily929.dev

import android.graphics.Rect
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Verifies real foldable device postures (open, book, tabletop) and hinge clearance across
 * the adaptive reader spread, ordinary surfaces, and transient dialogs (AR-L6, AR-L7, AR-L8, AR-S14).
 */
@RunWith(AndroidJUnit4::class)
class AdaptiveFoldPostureUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** Ensures the product-shell lane is active before each test. */
    @Before
    fun setUp() {
        harness.assumeProductShellLane()
    }

    /** Book posture (vertical hinge) separates RTL spread panes and keeps Home + picker clear of the hinge. */
    @Test
    fun bookPostureSeparatesReaderSpreadAndKeepsOrdinarySurfacesAndDialogsClearOfHinge() {
        val states = device.parseDeviceStateIds()
        val halfOpened = states.halfOpened
        assumeTrue("Device exposes HALF_OPENED foldable posture", halfOpened != null && states.opened != null)

        device.setOrientationNatural()
        try {
            harness.launchReader()
            assertTrue(
                "rail did not show when unfolded flat",
                harness.waitForResource(ID_ADAPTIVE_RAIL, ADAPTIVE_CONTENT_TIMEOUT_MS),
            )

            device.withDeviceState(checkNotNull(halfOpened)) {
                assertTrue(
                    "rail stayed visible over separating vertical hinge",
                    harness.waitUntilGone(ID_ADAPTIVE_RAIL, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                SystemClock.sleep(POSTURE_SETTLE_MS)
                val hingeX = device.displayWidth / 2
                val companion = harness.requireBounds(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS)
                val reader = harness.requireBounds(ID_READER_SURFACE, ADAPTIVE_CONTENT_TIMEOUT_MS)
                assertTrue(
                    "book posture companion must stay left of hinge ($hingeX): companion=$companion",
                    companion.right <= hingeX + HINGE_TOLERANCE_PX,
                )
                assertTrue(
                    "book posture scripture must stay right of hinge ($hingeX): reader=$reader",
                    reader.left >= hingeX - HINGE_TOLERANCE_PX,
                )
                assertTrue(
                    "book posture panes overlapped: companion=$companion reader=$reader",
                    companion.right <= reader.left,
                )

                harness.launchHome()
                val homeBounds = harness.requireBounds(ID_HOME_SCROLL, ADAPTIVE_CONTENT_TIMEOUT_MS)
                assertDoesNotCrossVerticalHinge("HomeScrollView", homeBounds, hingeX)

                harness.clickResource(ID_HOME_INDEX)
                val pickerBounds = harness.requireBounds(ID_PEREK_PICKER_CARD, ADAPTIVE_CONTENT_TIMEOUT_MS)
                assertDoesNotCrossVerticalHinge("PerekPickerCard", pickerBounds, hingeX)
            }

            harness.launchReader()
            assertTrue(
                "rail did not return after unfolding back to OPENED",
                harness.waitForResource(ID_ADAPTIVE_RAIL, ADAPTIVE_CONTENT_TIMEOUT_MS),
            )
        } finally {
            device.setOrientationNatural()
            device.unfreezeRotation()
        }
    }

    /** Tabletop posture (horizontal hinge) stacks scripture above companion and keeps dialogs clear of the fold. */
    @Test
    fun tabletopPostureSplitsReaderVerticallyAndKeepsDialogsClearOfHinge() {
        val states = device.parseDeviceStateIds()
        val halfOpened = states.halfOpened
        assumeTrue("Device exposes HALF_OPENED foldable posture", halfOpened != null && states.opened != null)

        device.setOrientationLeft()
        try {
            harness.launchReader()
            device.withDeviceState(checkNotNull(halfOpened)) {
                assertTrue(
                    "rail stayed visible over tabletop hinge",
                    harness.waitUntilGone(ID_ADAPTIVE_RAIL, ADAPTIVE_CONTENT_TIMEOUT_MS),
                )
                SystemClock.sleep(POSTURE_SETTLE_MS)
                val hingeY = device.displayHeight / 2
                val reader = harness.requireBounds(ID_READER_SURFACE, ADAPTIVE_CONTENT_TIMEOUT_MS)
                val companion = harness.requireBounds(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS)
                assertTrue(
                    "tabletop scripture must stay above hinge ($hingeY): reader=$reader",
                    reader.bottom <= hingeY + HINGE_TOLERANCE_PX,
                )
                assertTrue(
                    "tabletop companion must stay below hinge ($hingeY): companion=$companion",
                    companion.top >= hingeY - HINGE_TOLERANCE_PX,
                )
                assertTrue(
                    "tabletop panes overlapped: reader=$reader companion=$companion",
                    reader.bottom <= companion.top,
                )

                harness.launchHome()
                val homeBounds = harness.requireBounds(ID_HOME_SCROLL, ADAPTIVE_CONTENT_TIMEOUT_MS)
                assertDoesNotCrossHorizontalHinge("HomeScrollView", homeBounds, hingeY)
                if (!harness.waitForResource(ID_HOME_INDEX, ADAPTIVE_INTERACTION_TIMEOUT_MS)) {
                    device.swipe(
                        homeBounds.centerX(),
                        homeBounds.bottom - SWIPE_INSET_PX,
                        homeBounds.centerX(),
                        homeBounds.top + SWIPE_INSET_PX,
                        SWIPE_STEPS,
                    )
                }
                harness.clickResource(ID_HOME_INDEX)
                val pickerBounds = harness.requireBounds(ID_PEREK_PICKER_CARD, ADAPTIVE_CONTENT_TIMEOUT_MS)
                assertDoesNotCrossHorizontalHinge("PerekPickerCard", pickerBounds, hingeY)
            }
        } finally {
            device.setOrientationNatural()
            device.unfreezeRotation()
        }
    }

    private fun assertDoesNotCrossVerticalHinge(label: String, bounds: Rect, hingeX: Int) {
        val clearLeft = bounds.right <= hingeX + HINGE_TOLERANCE_PX
        val clearRight = bounds.left >= hingeX - HINGE_TOLERANCE_PX
        assertTrue(
            "$label crossed the vertical hinge at x=$hingeX: bounds=$bounds",
            clearLeft || clearRight,
        )
    }

    private fun assertDoesNotCrossHorizontalHinge(label: String, bounds: Rect, hingeY: Int) {
        val clearTop = bounds.bottom <= hingeY + HINGE_TOLERANCE_PX
        val clearBottom = bounds.top >= hingeY - HINGE_TOLERANCE_PX
        assertTrue(
            "$label crossed the horizontal hinge at y=$hingeY: bounds=$bounds",
            clearTop || clearBottom,
        )
    }

    private companion object {
        private const val POSTURE_SETTLE_MS = 600L
        private const val HINGE_TOLERANCE_PX = 8
        private const val SWIPE_INSET_PX = 24
        private const val SWIPE_STEPS = 18
    }
}
