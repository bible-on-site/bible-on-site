package com.tanah.daily929.dev

import android.os.ParcelFileDescriptor
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.calendar.learning.CalendarMonth
import com.tanah.daily929.dev.calendar.learning.CalendarSelection
import com.tanah.daily929.dev.calendar.learning.CalendarViewMode
import com.tanah.daily929.dev.calendar.learning.LearningCalendarPolicy
import com.tanah.daily929.dev.calendar.learning.cycle
import com.tanah.daily929.dev.calendar.learning.cycleName
import com.tanah.daily929.dev.calendar.learning.jerusalemLearningDate
import com.tanah.daily929.dev.calendar.pdf.CalendarPdfAssetResolver
import com.tanah.daily929.dev.calendar.pdf.CalendarPdfRequest
import com.tanah.daily929.dev.config.AndroidAppConfigurationFactory
import com.tanah.daily929.dev.network.JavaNetApiTransport
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URI
import java.time.Instant
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Verifies the calendar PDF export against the live production assets manifest:
 * the tap downloads the published artifact, and ineligible selections explain
 * the unavailability instead of offering a download.
 */
@RunWith(AndroidJUnit4::class)
class LearningCalendarPdfUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device get() = harness.device

    /** AC-5: the export of the initially shown month downloads the artifact the live manifest publishes. */
    @Test
    fun exportDownloadsThePublishedArtifact() {
        composeLearningCalendar(harness, instrumentation, FIXED_INSTANT)
        val today = jerusalemLearningDate(FIXED_INSTANT.toEpochMilli())
        val month = CalendarMonth.of(today)
        val artifact = liveManifestArtifact("month:${month.year * MONTH_KEY_YEAR_FACTOR + month.month}")
        val configuration = AndroidAppConfigurationFactory.create(harness.context)

        // The same resolution the tap performs, proven against the independently fetched manifest:
        // the published object URL wins over the website fallback.
        val selection = CalendarSelection(CalendarViewMode.MONTH, month)
        val resolver = CalendarPdfAssetResolver(JavaNetApiTransport(), configuration.assetsBaseUrl())
        val resolved = CalendarPdfRequest(selection).resolve(resolver, configuration.websiteUrl())
        assertEquals(
            "${configuration.assetsBaseUrl()}/${artifact.objectKey}",
            resolved,
        )

        val export = checkNotNull(
            device.wait(
                Until.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "CalendarDownloadPdf")),
                ADAPTIVE_INTERACTION_TIMEOUT_MS,
            ),
        ) { "the PDF export button never rendered" }
        assertTrue("the export of the current month must be enabled", export.isEnabled)
        // Prior runs leave downloaded copies whose existence makes the browser
        // re-download confirmation-only; clearing them keeps the tap deterministic.
        shell("rm -f /sdcard/Download/learning-calendar-*")
        export.click()

        awaitDownload(artifactStem(artifact.filename))
    }

    /** AC-5: a cycle whose export has not opened disables the button and explains why. */
    @Test
    fun ineligibleCycleExplainsUnavailability() {
        composeLearningCalendar(harness, instrumentation, FIXED_INSTANT)
        val today = jerusalemLearningDate(FIXED_INSTANT.toEpochMilli())
        val policy = LearningCalendarPolicy(calendarSchedule, today)
        harness.clickResource("CalendarCyclePicker")
        val futureCycle = checkNotNull(
            device.wait(
                Until.findObject(By.text(cycleName(policy.schedule.cycle(FUTURE_CYCLE_NUMBER)))),
                ADAPTIVE_INTERACTION_TIMEOUT_MS,
            ),
        ) { "the cycle picker never offered the future cycle" }
        futureCycle.click()

        val export = checkNotNull(
            device.wait(
                Until.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "CalendarDownloadPdf")),
                ADAPTIVE_INTERACTION_TIMEOUT_MS,
            ),
        ) { "the PDF export button never rendered" }
        assertFalse("the export of a far-future cycle must be disabled", export.isEnabled)
        assertTrue(
            "the unavailability explanation never rendered",
            device.wait(Until.hasObject(By.text(UNAVAILABILITY_COPY)), ADAPTIVE_INTERACTION_TIMEOUT_MS) == true,
        )
    }

    /**
     * The artifact lands in the shared downloads collection — the criterion's exact
     * user-facing claim. UiAutomation shell access reads the directory listing
     * directly, independent of whichever download surface the browser happens to show.
     * Repeated runs collide into deduplicated names, so the oracle counts matching
     * entries and waits for a new one.
     */
    private fun awaitDownload(stem: String) {
        val deadline = System.nanoTime() + DOWNLOAD_TIMEOUT_MS * NANOS_PER_MILLI
        while (System.nanoTime() < deadline) {
            if (downloadArtifacts(stem) > 0) return
            Thread.sleep(DOWNLOAD_POLL_MS)
        }
        fail("no $stem artifact appeared in the downloads collection")
    }

    /** Count of downloaded entries carrying the artifact [stem]. */
    private fun downloadArtifacts(stem: String): Int = shell("ls /sdcard/Download")
        .lineSequence()
        .count { stem in it }

    private fun shell(command: String): String {
        val pipe = instrumentation.uiAutomation.executeShellCommand(command)
        return ParcelFileDescriptor.AutoCloseInputStream(pipe).bufferedReader().use { it.readText() }
    }

    /** Fixed instants, oracle constants and copy shared by the verification flow. */
    companion object {
        private val FIXED_INSTANT: Instant = Instant.parse("2025-10-27T12:00:00Z")
        private const val MONTH_KEY_YEAR_FACTOR = 100
        private const val FUTURE_CYCLE_NUMBER = 2
        private const val DOWNLOAD_TIMEOUT_MS = 25_000L
        private const val DOWNLOAD_POLL_MS = 400L
        private const val NANOS_PER_MILLI = 1_000_000L
        private const val UNAVAILABILITY_COPY = "ייצוא PDF זמין למחזור הנוכחי ולמחזור הבא החל משנה לפני תחילתו"
    }
}

/** The collision-stable part of a download filename — deduplicated copies insert " (n)" before the extension. */
private fun artifactStem(filename: String): String = filename.removeSuffix(".pdf")

/** One published artifact row of the live manifest — the download oracle. */
private data class LiveArtifact(val objectKey: String, val filename: String)

/**
 * Fetches the production manifest independently of the product resolver and reads
 * one artifact row. A missing row fails the test — the pipeline publishes every
 * in-bounds month, so absence is a real publication regression, not test noise.
 */
private fun liveManifestArtifact(key: String): LiveArtifact {
    val body = httpGet("$PRODUCTION_ASSETS_BASE/generated/calendar-pdf/manifest.json")
    val root = Json.parseToJsonElement(body).jsonObject
    val artifacts = root.getValue("artifacts").jsonObject
    val artifact = checkNotNull(artifacts[key]?.jsonObject) {
        "the live manifest publishes no artifact for $key"
    }
    return LiveArtifact(
        objectKey = artifact.getValue("object").jsonPrimitive.content,
        filename = artifact.getValue("filename").jsonPrimitive.content,
    )
}

private fun httpGet(url: String): String {
    val connection = URI.create(url).toURL().openConnection() as HttpURLConnection
    connection.connectTimeout = NETWORK_TIMEOUT_MS
    connection.readTimeout = NETWORK_TIMEOUT_MS
    return try {
        if (connection.responseCode !in HTTP_SUCCESS_RANGE) {
            throw IOException("GET $url answered ${connection.responseCode}")
        }
        connection.inputStream.bufferedReader().readText()
    } finally {
        connection.disconnect()
    }
}

private const val PRODUCTION_ASSETS_BASE = "https://bible-on-site-assets.s3.il-central-1.amazonaws.com"
private const val NETWORK_TIMEOUT_MS = 15_000
private val HTTP_SUCCESS_RANGE = 200..299
