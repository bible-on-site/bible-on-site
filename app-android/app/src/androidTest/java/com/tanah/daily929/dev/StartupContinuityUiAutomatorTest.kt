package com.tanah.daily929.dev

import android.app.Activity
import android.graphics.Rect
import android.os.SystemClock
import android.provider.Settings
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.content.SourceVersionMarker
import com.tanah.daily929.dev.shell.ShellStartupBinder
import com.tanah.daily929.dev.startup.StartupPipeline
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Device continuity evidence for packaged-database startup adoption and the one-shot loading surface. */
@RunWith(AndroidJUnit4::class)
class StartupContinuityUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = UiDevice.getInstance(instrumentation)
    private val context = instrumentation.targetContext

    /** An upgrade marker mismatch is reconciled once, then the next startup reuses both exact files. */
    @Test
    fun packagedDatabaseRefreshIsExactlyOncePerVersion() {
        harness.assumeProductShellLane()
        val database = context.filesDir.resolve(BundledContentDatabaseContracts.TANAH_VIEW_FILE_NAME)
        val marker = File(database.path + SourceVersionMarker.SUFFIX)
        val temporary = File(context.filesDir, ".${database.name}.tmp")
        deletePackagedDatabaseArtifacts()

        launchHomeAndClose()
        val sourceVersion = "${BuildConfig.VERSION_NAME}+${BuildConfig.VERSION_CODE}"
        assertTrue("packaged database was not adopted", database.isFile)
        assertTrue("packaged database marker was not written", marker.isFile)
        val initialMarker = marker.readText()
        assertTrue("marker does not name this version", initialMarker.startsWith("$sourceVersion:"))

        val copyStat = initialMarker.substringAfter(':', missingDelimiterValue = "")
        assertTrue("marker does not carry copy stats", copyStat.isNotBlank())
        marker.writeText("upgrade-test+0:$copyStat")
        val adoptedDatabase = fileIdentity(database)

        launchHomeAndClose()
        assertEquals("upgrade re-copied identical packaged bytes", adoptedDatabase, fileIdentity(database))
        val refreshedMarkerText = marker.readText()
        assertTrue("upgrade did not refresh the marker", refreshedMarkerText.startsWith("$sourceVersion:"))
        assertFalse("upgrade left a temporary database copy", temporary.isFile)
        val refreshedDatabase = fileIdentity(database)
        val refreshedMarker = fileIdentity(marker)

        launchHomeAndClose()
        assertEquals("second launch rewrote the database", refreshedDatabase, fileIdentity(database))
        assertEquals("second launch rewrote the marker", refreshedMarker, fileIdentity(marker))
        assertEquals("second launch changed the marker text", refreshedMarkerText, marker.readText())
    }

    /** Recreation after completed startup returns directly to Home without re-composing the loading surface. */
    @Test
    fun loadingScreenDoesNotReappearAfterStartupCompletes() {
        harness.assumeProductShellLane()
        ActivityScenario.launch(MainActivity::class.java).use {
            assertTrue("home did not open", harness.waitForResource(ID_HOME_SCROLL, ADAPTIVE_STARTUP_TIMEOUT_MS))
            assertFalse("loading stayed visible after startup", device.hasObject(loadingSelector()))
            val original = checkNotNull(instrumentation.resumedActivity()) { "home activity did not resume" }

            val outcome = recreateWhileObservingStartupSurface(original)
            assertNotNull("recreated activity did not resume", outcome.replacement)
            assertNotSame("recreation reused the destroyed activity", original, outcome.replacement)
            assertFalse("loading reappeared during recreation", outcome.loadingSeen)
            assertTrue("home did not return after recreation", outcome.homeSeen)
            assertFalse("loading remained visible after recreation", device.hasObject(loadingSelector()))
        }
    }

    /** Reduced-motion startup still shows loading, but its indicator is a static progress arc. */
    @Test
    fun reducedMotionLoadingIndicatorIsVisibleAndStaticDuringStartup() {
        harness.assumeProductShellLane()
        val originalScale = Settings.Global.getFloat(
            context.contentResolver,
            Settings.Global.ANIMATOR_DURATION_SCALE,
            1f,
        )
        val startupReadStarted = CountDownLatch(1)
        val releaseStartupRead = CountDownLatch(1)
        installGatedCatalogRead(startupReadStarted, releaseStartupRead)
        try {
            device.executeShellCommand("settings put global animator_duration_scale 0")
            assertTrue(
                "reduced-motion setting was not applied",
                Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE) == 0f,
            )
            ActivityScenario.launch(MainActivity::class.java).use {
                assertTrue(
                    "catalog startup read did not start",
                    startupReadStarted.await(STARTUP_GATE_TIMEOUT_MS, TimeUnit.MILLISECONDS),
                )
                assertTrue(
                    "loading screen did not appear during startup",
                    harness.waitForResource(ID_LOADING_SCREEN, ADAPTIVE_STARTUP_TIMEOUT_MS),
                )
                assertTrue(
                    "loading indicator did not appear during startup",
                    harness.waitForResource(ID_LOADING_INDICATOR, ADAPTIVE_INTERACTION_TIMEOUT_MS),
                )
                val indicator = checkNotNull(
                    device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_LOADING_INDICATOR)),
                ) { "loading indicator disappeared before it could be measured" }
                val bounds = indicator.visibleBounds
                val first = capturePixels(bounds)
                SystemClock.sleep(ANIMATION_SAMPLE_MS)
                val second = capturePixels(bounds)
                assertTrue(
                    "loading indicator pixels did not contain visible progress ink",
                    first.distinct().size > 1,
                )
                assertTrue(
                    "loading indicator kept animating with reduced motion enabled",
                    first.contentEquals(second),
                )
                releaseStartupRead.countDown()
                assertTrue(
                    "home did not open after the gated startup read completed",
                    harness.waitForResource(ID_HOME_SCROLL, ADAPTIVE_STARTUP_TIMEOUT_MS),
                )
            }
        } finally {
            releaseStartupRead.countDown()
            MainActivity.startupCatalogReadOverride = null
            device.executeShellCommand("settings put global animator_duration_scale $originalScale")
        }
    }

    private fun launchHomeAndClose() {
        ActivityScenario.launch(MainActivity::class.java).use {
            assertTrue("home did not open", harness.waitForResource(ID_HOME_SCROLL, ADAPTIVE_STARTUP_TIMEOUT_MS))
        }
        instrumentation.waitForIdleSync()
    }

    private fun recreateWhileObservingStartupSurface(original: Activity): RecreationObservation {
        instrumentation.runOnMainSync { original.recreate() }
        var replacement: Activity? = null
        var loadingSeen = false
        var homeSeen = false
        val deadline = SystemClock.uptimeMillis() + ADAPTIVE_STARTUP_TIMEOUT_MS
        while (SystemClock.uptimeMillis() < deadline && (replacement == null || !homeSeen)) {
            loadingSeen = loadingSeen || device.hasObject(loadingSelector())
            homeSeen = homeSeen || device.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_HOME_SCROLL))
            val resumed = instrumentation.resumedActivity()
            if (resumed != null && resumed !== original) {
                replacement = resumed
            }
            SystemClock.sleep(STARTUP_SURFACE_POLL_MS)
        }
        return RecreationObservation(replacement, loadingSeen, homeSeen)
    }

    private fun installGatedCatalogRead(started: CountDownLatch, release: CountDownLatch) {
        MainActivity.startupCatalogReadOverride = { activity ->
            val realRead = ShellStartupBinder.catalogRead(activity)
            StartupPipeline.LocalRead(realRead.name) {
                started.countDown()
                check(release.await(STARTUP_GATE_TIMEOUT_MS, TimeUnit.MILLISECONDS)) {
                    "the test did not release the startup read"
                }
                realRead.blockingRead()
            }
        }
    }

    private fun deletePackagedDatabaseArtifacts() {
        val database = context.filesDir.resolve(BundledContentDatabaseContracts.TANAH_VIEW_FILE_NAME)
        database.delete()
        File(database.path + SourceVersionMarker.SUFFIX).delete()
        File(context.filesDir, ".${database.name}.tmp").delete()
        File(database.path + "-wal").delete()
        File(database.path + "-shm").delete()
    }

    private fun capturePixels(bounds: Rect): IntArray {
        val screenshot = checkNotNull(instrumentation.uiAutomation.takeScreenshot()) { "Screenshot unavailable" }
        try {
            val left = bounds.left.coerceAtLeast(0)
            val top = bounds.top.coerceAtLeast(0)
            val right = bounds.right.coerceAtMost(screenshot.width)
            val bottom = bounds.bottom.coerceAtMost(screenshot.height)
            check(right > left && bottom > top) { "Loading indicator is outside the screenshot: $bounds" }
            val width = right - left
            val height = bottom - top
            val pixels = IntArray(width * height)
            screenshot.getPixels(pixels, 0, width, left, top, width, height)
            return pixels
        } finally {
            screenshot.recycle()
        }
    }

    private fun fileIdentity(file: File): FileIdentity = FileIdentity(
        length = file.length(),
        lastModified = file.lastModified(),
        inode = android.system.Os.stat(file.absolutePath).st_ino,
    )

    private fun loadingSelector() = By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_LOADING_SCREEN)

    private data class FileIdentity(val length: Long, val lastModified: Long, val inode: Long)

    private data class RecreationObservation(
        val replacement: Activity?,
        val loadingSeen: Boolean,
        val homeSeen: Boolean,
    )

    private companion object {
        private const val ID_LOADING_SCREEN = "LoadingScreen"
        private const val ID_LOADING_INDICATOR = "LoadingIndicator"
        private const val STARTUP_SURFACE_POLL_MS = 20L
        private const val ANIMATION_SAMPLE_MS = 180L
        private const val STARTUP_GATE_TIMEOUT_MS = 10_000L
    }
}
