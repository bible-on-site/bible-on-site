package com.tanah.daily929.dev

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import com.tanah.daily929.dev.reader.ui.ReaderTheme
import com.tanah.daily929.dev.shell.areSystemAnimationsEnabled
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/**
 * API 35 device verification for TalkBack semantics, dark/light Material 3 theming,
 * and reduced-motion (ANIMATOR_DURATION_SCALE = 0) across shell and reader surfaces.
 */
@RunWith(AndroidJUnit4::class)
class AccessibilityThemingReducedMotionUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** Reader menu toggles expose TalkBack descriptions, checkbox semantics, and 48dp targets. */
    @Test
    fun readerMenuAndSearchExposeCleanTalkBackSemantics() {
        harness.assumeProductShellLane()
        harness.launchReader()
        harness.clickResource("ReaderMenuButton")
        assertTrue("ReaderMenuOverlay did not open", harness.waitForResource("ReaderMenuOverlay"))

        val density = instrumentation.targetContext.resources.displayMetrics.density
        val minTargetPx = (48f * density).toInt()
        val toggleExpectations = listOf(
            "ShnayimMikraCheckBox" to "שניים מקרא ואחד תרגום",
            "TikkunKorimCheckBox" to "תיקון קוראים",
            "DivineNameMaskingCheckBox" to "הסתר שם השם",
        )
        for ((resourceName, expectedDescription) in toggleExpectations) {
            val node = device.wait(Until.findObject(By.res("$ID_PREFIX$resourceName")), ADAPTIVE_CONTENT_TIMEOUT_MS)
            assertNotNull("Missing menu toggle $resourceName", node)
            assertEquals(expectedDescription, node.contentDescription)
            assertTrue("$resourceName should be checkable", node.isCheckable)
            assertTrue(
                "$resourceName height ${node.visibleBounds.height()}px < ${minTargetPx}px",
                node.visibleBounds.height() >= minTargetPx,
            )
        }

        // Open in-reader search and verify SearchNavigationButton exposes its Hebrew content description.
        val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
        instrumentation.runOnMainSync {
            surface.menu.hideMenu()
            checkNotNull(surface.searchOverlay).open()
        }
        val navButton = device.wait(
            Until.findObject(By.res("${ID_PREFIX}SearchNavigationButton")),
            ADAPTIVE_CONTENT_TIMEOUT_MS,
        )
        assertNotNull("Missing SearchNavigationButton", navButton)
        assertTrue(
            "SearchNavigationButton height ${navButton.visibleBounds.height()}px < ${minTargetPx}px",
            navButton.visibleBounds.height() >= minTargetPx,
        )
        assertTrue(
            "SearchNavigationButton missing Hebrew close description",
            navButton.contentDescription == "סגירת החיפוש" || navButton.hasObject(By.desc("סגירת החיפוש")),
        )
    }

    /** Dark and light system modes switch ReaderTheme and keep Home + Reader Search usable. */
    @Test
    fun darkAndLightThemesApplyCleanlyAcrossShellAndReader() {
        harness.assumeProductShellLane()
        val previousNightMode = device.executeShellCommand("cmd uimode night").trim()
        try {
            device.executeShellCommand("cmd uimode night yes")
            harness.launchReader()
            val darkSurface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
            instrumentation.runOnMainSync {
                assertTrue("Expected dark mode on reader surface", ReaderTheme.isDark(darkSurface.context))
                checkNotNull(darkSurface.searchOverlay).open()
            }
            assertTrue("Reader search did not open in dark mode", harness.waitForResource("SearchPanel"))

            device.executeShellCommand("cmd uimode night no")
            harness.launchReader()
            val lightSurface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
            instrumentation.runOnMainSync {
                assertFalse("Expected light mode on reader surface", ReaderTheme.isDark(lightSurface.context))
            }
            assertTrue("Reader surface missing in light mode", harness.waitForResource(ID_READER_SURFACE))
        } finally {
            restoreNightMode(previousNightMode)
        }
    }

    /** Reduced motion (ANIMATOR_DURATION_SCALE = 0) completes shell transitions and reader jumps without animation. */
    @Test
    fun reducedMotionDisablesShellAndReaderAnimationsCleanly() {
        harness.assumeProductShellLane()
        val previousScale = device.executeShellCommand("settings get global animator_duration_scale").trim()
        try {
            device.executeShellCommand("settings put global animator_duration_scale 0")
            harness.launchHome()
            assertFalse(
                "areSystemAnimationsEnabled should be false at scale 0",
                areSystemAnimationsEnabled(instrumentation.targetContext),
            )
            harness.clickResource(ID_HOME_INDEX)
            assertTrue("Index picker did not open under reduced motion", harness.waitForResource(ID_PEREK_PICKER_CARD))
            assertTrue(device.pressBack())
            assertTrue("Index picker did not close under reduced motion", harness.waitUntilGone(ID_PEREK_PICKER_CARD))

            harness.launchReader()
            val surface = checkNotNull(instrumentation.awaitReaderSurface(ADAPTIVE_CONTENT_TIMEOUT_MS))
            instrumentation.runOnMainSync {
                val page = surface.carousel.currentPage() as? PerekPageContentView
                assertNotNull("Current reader page should be PerekPageContentView", page)
                page?.scrollToPasuk(1)
            }
            assertTrue(
                "Reader surface should remain visible after reduced-motion jump",
                harness.waitForResource(ID_READER_SURFACE),
            )
        } finally {
            val restoreValue = previousScale.takeIf { it.isNotEmpty() && it != "null" } ?: "1.0"
            device.executeShellCommand("settings put global animator_duration_scale $restoreValue")
        }
    }

    private fun restoreNightMode(previousOutput: String) {
        val mode = when {
            previousOutput.contains("yes", ignoreCase = true) -> "yes"
            previousOutput.contains("no", ignoreCase = true) -> "no"
            else -> "auto"
        }
        device.executeShellCommand("cmd uimode night $mode")
    }
}

private const val ID_PREFIX = "com.tanah.daily929:id/"
