package com.tanah.daily929.dev

import android.graphics.Rect
import android.os.SystemClock
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import org.junit.Assert.assertTrue

private const val ID_PERUSHIM_VIEWPORT = "PerushimContentViewport"
private const val ID_PERUSHIM_DRAG_HANDLE = "PerushimDragHandle"
private const val ID_INLINE_PERUSH_NAME = "InlinePerushName"
private const val ID_SETTINGS_OVERVIEW = "SettingsOverview"
private const val ID_EXTENSION_PACKS_CATEGORY = "ExtensionPacksContentColumn"
private const val ID_SETTINGS_PACKS_ROW = "SettingsPacksRow"
private const val PERUSHIM_SHEET_SETTLE_TIMEOUT_MS = 5_000L
private const val PERUSHIM_SHEET_POLL_MS = 100L
private const val PERUSHIM_SHEET_SWIPE_STEPS = 24
private const val BACK_NAVIGATION_ATTEMPTS = 3

/** Perushim-pack UiAutomator primitives shared by the acceptance lifecycle and progress proofs. */
internal object PerushimAcceptanceFixtures {
    /** Opens the compact selector sheet, or the selector contents of a docked companion pane. */
    fun openPerushimSelector(harness: AdaptiveDeviceHarness) {
        if (harness.device.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PERUSHIM_VIEWPORT))) {
            return
        }
        if (harness.device.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_COMPANION_PANE))) {
            if (harness.device.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_COMPANION_READING))) {
                harness.clickResource(ID_COMPANION_TOGGLE)
            }
        } else {
            harness.clickResource(ID_PERUSHIM_CHEVRON)
        }
        assertTrue(
            "perushim selector did not open",
            harness.waitForResource(ID_PERUSHIM_VIEWPORT, ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
    }

    /** Expands the compact sheet far enough that its lower actions are stable click targets. */
    fun expandCompactPerushimSheet(harness: AdaptiveDeviceHarness) {
        if (harness.device.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_COMPANION_PANE))) {
            return
        }
        val handle = harness.requireBounds(ID_PERUSHIM_DRAG_HANDLE, ADAPTIVE_INTERACTION_TIMEOUT_MS)
        val x = handle.centerX()
        assertTrue(harness.device.swipe(x, handle.centerY(), x, handle.centerY() / 2, PERUSHIM_SHEET_SWIPE_STEPS))
        awaitSettledSheet(harness)
    }

    /** Selects the first available perush, closes the compact sheet, and waits for inline commentary. */
    fun selectFirstInlinePerush(harness: AdaptiveDeviceHarness) {
        expandCompactPerushimSheet(harness)
        assertTrue(
            "no perush checkbox rendered",
            harness.device.wait(
                Until.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PERUSH_CHECKBOX)),
                ADAPTIVE_CONTENT_TIMEOUT_MS,
            ) == true,
        )
        val checkbox = checkNotNull(
            harness.device.findObjects(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PERUSH_CHECKBOX)).firstOrNull(),
        ) { "no perush checkbox rendered" }
        if (!checkbox.isChecked) {
            checkbox.click()
        }
        if (!harness.device.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_COMPANION_PANE))) {
            harness.clickResource(ID_PERUSHIM_CHEVRON)
            assertTrue(
                "perushim sheet did not close after selection",
                harness.waitUntilGone(ID_PERUSHIM_VIEWPORT, ADAPTIVE_INTERACTION_TIMEOUT_MS),
            )
        }
        assertTrue(
            "inline commentary did not render after selection",
            harness.waitForResource(ID_INLINE_PERUSH_NAME, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
    }

    /** Uses the reader empty state's real affordance to install the bundled offline notes pack. */
    fun installPerushimPackFromReader(harness: AdaptiveDeviceHarness) {
        openPerushimSelector(harness)
        expandCompactPerushimSheet(harness)
        harness.clickResource(ID_GO_TO_PERUSHIM_SETTINGS)
        assertTrue(
            "the one-shot download request did not reach preferences",
            harness.waitForResource(ID_CANCEL_PERUSHIM_DOWNLOAD, ADAPTIVE_INTERACTION_TIMEOUT_MS) ||
                harness.waitForResource(ID_REMOVE_PERUSHIM, ADAPTIVE_INSTALL_TIMEOUT_MS),
        )
        assertTrue(
            "the bundled notes pack did not finish validation/materialization",
            harness.waitForResource(ID_REMOVE_PERUSHIM, ADAPTIVE_INSTALL_TIMEOUT_MS),
        )
    }

    /** Returns from pack preferences to the reader underneath without relaunching the process. */
    fun returnToReader(harness: AdaptiveDeviceHarness) {
        repeat(BACK_NAVIGATION_ATTEMPTS) {
            if (harness.waitForResource(ID_READER_SURFACE, 1_000L)) {
                return
            }
            harness.device.pressBack()
        }
        assertTrue(
            "Back navigation did not return to the reader",
            harness.waitForResource(ID_READER_SURFACE, ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
    }

    /** Opens the content-packs preferences category from a fresh Home launch. */
    fun openPacksPreferences(harness: AdaptiveDeviceHarness) {
        harness.launchHome()
        harness.clickResource("HomePreferences")
        assertTrue(
            "settings overview did not open",
            harness.waitForResource(ID_SETTINGS_OVERVIEW, ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
        harness.clickResource(ID_SETTINGS_PACKS_ROW)
        assertTrue(
            "content-packs settings did not open",
            harness.waitForResource(ID_EXTENSION_PACKS_CATEGORY, ADAPTIVE_INTERACTION_TIMEOUT_MS),
        )
    }

    private fun awaitSettledSheet(harness: AdaptiveDeviceHarness) {
        val deadline = SystemClock.uptimeMillis() + PERUSHIM_SHEET_SETTLE_TIMEOUT_MS
        var previous: Rect? = null
        var current = harness.requireBounds(ID_PERUSHIM_DRAG_HANDLE, ADAPTIVE_INTERACTION_TIMEOUT_MS)
        while (current != previous) {
            assertTrue("perushim sheet did not settle", SystemClock.uptimeMillis() < deadline)
            SystemClock.sleep(PERUSHIM_SHEET_POLL_MS)
            previous = current
            current = harness.requireBounds(ID_PERUSHIM_DRAG_HANDLE, ADAPTIVE_INTERACTION_TIMEOUT_MS)
        }
    }
}
