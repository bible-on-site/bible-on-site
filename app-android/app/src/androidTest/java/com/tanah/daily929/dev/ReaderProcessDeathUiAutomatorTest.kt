package com.tanah.daily929.dev

import android.app.Instrumentation
import android.os.Bundle
import android.os.Process
import android.view.View
import android.view.inspector.WindowInspector
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.recitation.RecitationLibrary
import com.tanah.daily929.dev.recitation.RecitationState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeNotNull
import org.junit.Test
import org.junit.runner.RunWith

/** Probes the live reader on each side of the host-driven process kill. */
@RunWith(AndroidJUnit4::class)
class ReaderProcessDeathUiAutomatorTest {
    /** Measures the live reader without relaunching or modifying the restored task. */
    @Test
    fun probeSavedReaderTask() {
        val arguments = InstrumentationRegistry.getArguments()
        val phase = arguments.getString("readerProcessDeathPhase")
        assumeNotNull(phase)
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val reader = instrumentation.processDeathReader()
        when (phase) {
            "before" -> instrumentation.prepareForProcessDeath(reader)
            "after" -> instrumentation.verifyAfterProcessDeath(reader, arguments)
            else -> error("Unknown process death phase: $phase")
        }
    }
}

private fun Instrumentation.prepareForProcessDeath(reader: PerekReaderSurface) {
    val library = reader.recitation.privateField<RecitationLibrary>("library")
    library.refresh()
    checkNotNull(library.track(PROCESS_DEATH_PEREK)) {
        "Build the internal APK with a recitation catalog and pack for perek $PROCESS_DEATH_PEREK"
    }
    if (!library.isInstalled(PROCESS_DEATH_PEREK)) library.download(PROCESS_DEATH_PEREK)
    runOnMainSync {
        reader.preferences.qriynotEnabled = true
        reader.preferences.recitationAutoScroll = false
        reader.recitation.refresh()
    }
    await("the enabled play control") {
        reader.findViewById<View>(R.id.HeaderPlayButton)?.isEnabled == true
    }
    runOnMainSync { check(reader.findViewById<View>(R.id.HeaderPlayButton).performClick()) }
    await("an advancing recitation") {
        reader.playingState == RecitationState.PLAYING && (reader.engine.resumePoint?.sourceMs ?: 0.0) > 0.0
    }
    val reading = onMain {
        val page = reader.currentProcessDeathPage() ?: error("The selected perek is not laid out")
        val row = checkNotNull(page.processDeathRow())
        val layout = checkNotNull(row.layout)
        assertTrue("The test pasuk must have a wrapped line", layout.lineCount >= 2)
        val line = layout.lineCount / 2
        val middleOfLine = (layout.getLineTop(line) + layout.getLineBottom(line)) / 2
        page.scrollView.scrollBy(0, middleOfLine - page.readingEdgeIn(row))
        checkNotNull(page.measureReading()).also { assertEquals(line, it.line) }
    }
    assertTrue("No intra-pasuk position was reached", reading.line > 0)
    reportReading(reader, reading, expectedPlayback = RecitationState.PLAYING)
}

private fun Instrumentation.verifyAfterProcessDeath(reader: PerekReaderSurface, arguments: Bundle) {
    val expected = checkNotNull(arguments.getString("readerBefore")).split(',').map(String::toInt)
    val (beforePid, line, lineCount) = expected
    assertTrue("The emulator reused the original process", Process.myPid() != beforePid)
    await("a real paused recitation") {
        reader.playingState == RecitationState.PAUSED
    }
    val reading = onMain { checkNotNull(reader.currentProcessDeathPage()?.measureReading()) }
    assertEquals("Restored line count", lineCount, reading.lineCount)
    assertEquals("Restored intra-pasuk line", line, reading.line)
    reportReading(reader, reading, expectedPlayback = RecitationState.PAUSED)
}

private fun Instrumentation.processDeathReader(): PerekReaderSurface {
    var reader: PerekReaderSurface? = null
    await("the laid-out process death reader") {
        reader = WindowInspector.getGlobalWindowViews().firstNotNullOfOrNull(::findReaderSurface)
            ?.takeIf { surface ->
                surface.currentProcessDeathPage()?.let { page ->
                    !page.landingVerificationActive && page.processDeathRow()?.layout != null
                } == true
            }
        reader != null
    }
    return checkNotNull(reader)
}

private fun Instrumentation.reportReading(
    reader: PerekReaderSurface,
    reading: ProcessDeathReading,
    expectedPlayback: RecitationState,
) {
    val point = onMain {
        assertEquals(expectedPlayback, reader.playingState)
        checkNotNull(reader.engine.resumePoint) { "Missing the real recitation resume point" }
    }
    assertEquals(expectedPlayback == RecitationState.PLAYING, point.playing)
    assertTrue("The recitation never advanced", point.sourceMs > 0.0)
    sendStatus(
        2,
        Bundle().apply {
            putString(
                "readerMeasurement",
                listOf(Process.myPid(), reading.line, reading.lineCount).joinToString(","),
            )
            putString(
                "readerEvidence",
                "pid=${Process.myPid()} perek=$PROCESS_DEATH_PEREK pasuk=$PROCESS_DEATH_PASUK " +
                    "line=${reading.line + 1}/${reading.lineCount} lineOffset=${reading.lineOffset}px " +
                    "audio=$expectedPlayback sourceMs=${point.sourceMs}",
            )
        },
    )
}

private fun PerekReaderSurface.currentProcessDeathPage(): PerekPageContentView? =
    (carousel.currentPage() as? PerekPageContentView)?.takeIf { it.perekId == PROCESS_DEATH_PEREK }

private fun PerekPageContentView.processDeathRow(): TextView? =
    scrollView.findViewWithTag<View>(PROCESS_DEATH_PASUK)?.findViewById(R.id.PasukText)

private fun PerekPageContentView.measureReading(): ProcessDeathReading? {
    val row = processDeathRow()?.takeIf {
        it.layout != null && !landingVerificationActive &&
            scrollProbe.measureScrollAnchor()?.pasukNum == PROCESS_DEATH_PASUK
    } ?: return null
    val layout = checkNotNull(row.layout)
    val vertical = readingEdgeIn(row)
    return vertical.takeIf { it in 0 until layout.height }?.let {
        val line = layout.getLineForVertical(it)
        ProcessDeathReading(line, layout.lineCount, it - layout.getLineTop(line))
    }
}

private fun PerekPageContentView.readingEdgeIn(row: TextView): Int {
    val position = IntArray(2)
    scrollView.getLocationInWindow(position)
    val edge = position[1] + (callbacks?.topChromeObstructionPx() ?: 0)
    row.getLocationInWindow(position)
    return edge - position[1] - row.totalPaddingTop
}

private data class ProcessDeathReading(val line: Int, val lineCount: Int, val lineOffset: Int)

private const val PROCESS_DEATH_PEREK = 310
private const val PROCESS_DEATH_PASUK = 6
