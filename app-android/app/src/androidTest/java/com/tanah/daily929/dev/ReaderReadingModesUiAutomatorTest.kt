package com.tanah.daily929.dev

import android.app.Instrumentation
import android.graphics.Rect
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import androidx.test.uiautomator.waitForStableInActiveWindow
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.text.PasukDisplaySpans
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import com.tanah.daily929.dev.reader.ui.PerekReaderController
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.recitation.ALIGNMENT_READY
import com.tanah.daily929.dev.recitation.RecitationTrack
import com.tanah.daily929.dev.recitation.RecitationWord
import com.tanah.daily929.dev.recitation.sha256Hex
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Exercises native Perek reading modes without depending on downloaded recordings. */
@RunWith(AndroidJUnit4::class)
class ReaderReadingModesUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** Both rendered copies resolve to one canonical verse for selection and recitation. */
    @Test
    fun shnayimMikraRepeatsEveryPasukAndBothCopiesToggleTheSameSelection() {
        harness.assumeProductShellLane()
        harness.launchReader(perekId = BERESHIT)
        device.awaitReadingModeLayout()
        val surface = instrumentation.readingModeSurface()
        val single = instrumentation.readingModeRows(surface)
        val recording = recordingFor(instrumentation.canonicalPesukim(surface))

        device.chooseReadingMode(readerId("ShnayimMikraCheckBox"))
        val doubled = instrumentation.readingModeRows(surface)
        assertEquals(single.flatMap { listOf(it.number, it.number) }, doubled.map { it.number })
        assertEquals(single.map { it.text }, doubled.filterIndexed { index, _ -> index % 2 == 0 }.map { it.text })
        assertEquals(
            single.map { it.text.removePrefix("${Gematria.toLetters(it.number)} ") },
            doubled.filterIndexed { index, _ -> index % 2 == 1 }.map { it.text },
        )
        val first = doubled.first()
        val repeated = doubled[1]
        assertFalse("first copy must be visible", first.bounds.isEmpty)
        assertNotNull(recording.pasukRange(first.number))
        assertEquals(recording.pasukRange(first.number), recording.pasukRange(repeated.number))
        assertTrue(recording.matches(instrumentation.canonicalPesukim(surface)))

        assertTrue(
            device.swipe(
                first.bounds.centerX(), first.bounds.centerY(),
                first.bounds.centerX(), first.bounds.centerY(), LONG_PRESS_STEPS,
            ),
        )
        assertTrue(harness.waitForResource("SelectionCountLabel"))
        device.awaitReadingModeLayout()
        assertEquals(setOf(first.number), instrumentation.onUi { surface.controller.selectedPasukNums.toSet() })
        val selectedCopy = instrumentation.readingModeRows(surface)[1].bounds
        assertFalse("second copy must be visible", selectedCopy.isEmpty)
        assertTrue(device.click(selectedCopy.centerX(), selectedCopy.centerY()))
        assertTrue(harness.waitUntilGone("SelectionCountLabel"))
        assertTrue(instrumentation.onUi { surface.controller.selectedPasukNums.isEmpty() })
        device.chooseReadingMode(readerId("ShnayimMikraCheckBox"))
        assertEquals(single.map { it.text }, instrumentation.readingModeRows(surface).map { it.text })
    }

    /** Cantillation variants change scripture display but preserve canonical alignment. */
    @Test
    fun tachtonAndElyonChangeOnlyDisplayWithoutChangingPasukOrRecordingIdentity() {
        harness.assumeProductShellLane()
        harness.launchReader(perekId = SHEMOT_HADIBROT)
        device.awaitReadingModeLayout()
        val surface = instrumentation.readingModeSurface()
        val originalMode = instrumentation.onUi { surface.controller.modes.taamimMode() }
        val canonical = instrumentation.canonicalPesukim(surface)
        val recording = recordingFor(canonical)
        try {
            device.chooseReadingMode(By.text("משולב"))
            val combined = instrumentation.readingModeRows(surface)
            device.chooseReadingMode(By.text("טעם תחתון"), By.textContains("אָֽנֹכִי֙"))
            val tachton = instrumentation.readingModeRows(surface)
            instrumentation.assertCanonicalRecording(surface, canonical, recording)
            assertEquals(instrumentation.expectedReadingModeText(surface, canonical), tachton.map { it.text })

            device.chooseReadingMode(By.text("טעם עליון"), By.textContains("אָֽנֹכִ֖י"))
            val elyon = instrumentation.readingModeRows(surface)
            instrumentation.assertCanonicalRecording(surface, canonical, recording)
            assertEquals(combined.map { it.number }, tachton.map { it.number })
            assertEquals(combined.map { it.number }, elyon.map { it.number })
            assertEquals(combined.outsideHadibrot(), tachton.outsideHadibrot())
            assertEquals(combined.outsideHadibrot(), elyon.outsideHadibrot())
            assertEquals(instrumentation.expectedReadingModeText(surface, canonical), elyon.map { it.text })

            device.chooseReadingMode(By.text("משולב"), By.text(combined[1].text))
            assertEquals(combined.map { it.text }, instrumentation.readingModeRows(surface).map { it.text })
        } finally {
            instrumentation.runOnMainSync { surface.controller.modes.applyTaamimMode(originalMode) }
        }
    }

    private fun List<ReadingModeRow>.outsideHadibrot(): List<String> =
        filterNot { it.number in SHEMOT_PASSAGE }.map { it.text }

    private fun UiDevice.chooseReadingMode(choice: BySelector, changedText: BySelector? = null) {
        checkNotNull(findObject(readerId("ReaderMenuButton"))).click()
        checkNotNull(wait(Until.findObject(choice), ADAPTIVE_INTERACTION_TIMEOUT_MS))
        awaitReadingModeLayout()
        checkNotNull(findObject(choice)).click()
        assertTrue(wait(Until.gone(readerId("ReaderMenuOverlay")), ADAPTIVE_INTERACTION_TIMEOUT_MS))
        if (changedText != null) {
            assertTrue(
                "expected scripture did not render",
                wait(Until.hasObject(changedText), ADAPTIVE_CONTENT_TIMEOUT_MS),
            )
        }
        awaitReadingModeLayout()
    }
}

private const val BERESHIT = 1
private const val SHEMOT_HADIBROT = 70
private val SHEMOT_PASSAGE = 2..14
private const val LONG_PRESS_STEPS = 130
private const val WORD_INTERVAL_MS = 100.0

private data class ReadingModeRow(val number: Int, val text: String, val bounds: Rect)

private fun readerId(name: String): BySelector = By.res(ADAPTIVE_AUTOMATION_PACKAGE, name)

private fun UiDevice.awaitReadingModeLayout() {
    assertFalse("reader layout did not settle", waitForStableInActiveWindow(requireStableScreenshot = false).isTimeout)
}

private fun Instrumentation.readingModeSurface(): PerekReaderSurface {
    val activity = checkNotNull(resumedActivity())
    return onUi { activity.window.decorView.readingModeDescendants().filterIsInstance<PerekReaderSurface>().single() }
}

private fun <T : Any> Instrumentation.onUi(action: () -> T): T {
    var result: T? = null
    runOnMainSync { result = action() }
    return checkNotNull(result)
}

private fun Instrumentation.readingModeRows(surface: PerekReaderSurface): List<ReadingModeRow> = onUi {
    val page = surface.carousel.currentPage() as PerekPageContentView
    page.readingModeDescendants().filterIsInstance<TextView>().filter { it.id == R.id.PasukText }.map { row ->
        val bounds = Rect()
        if (!row.getGlobalVisibleRect(bounds)) bounds.setEmpty()
        ReadingModeRow(row.tag as Int, row.text.toString(), bounds)
    }.toList().also { check(it.isNotEmpty()) }
}

private fun View.readingModeDescendants(): Sequence<View> = sequence {
    yield(this@readingModeDescendants)
    val group = this@readingModeDescendants as? ViewGroup ?: return@sequence
    for (index in 0 until group.childCount) yieldAll(group.getChildAt(index).readingModeDescendants())
}

private fun Instrumentation.canonicalPesukim(surface: PerekReaderSurface): List<Pasuk> = onUi {
    val loaded = surface.controller.loads.loadState(surface.displayedPerekId) as PerekReaderController.LoadState.Loaded
    loaded.payload.pesukim
}

private fun Instrumentation.assertCanonicalRecording(
    surface: PerekReaderSurface,
    canonical: List<Pasuk>,
    recording: RecitationTrack,
) {
    val after = canonicalPesukim(surface)
    assertEquals(canonical.map { it.pasukNum }, after.map { it.pasukNum })
    assertTrue(recording.matches(after))
}

private fun Instrumentation.expectedReadingModeText(surface: PerekReaderSurface, canonical: List<Pasuk>): List<String> =
    onUi {
        val inputs = surface.controller.modes.displayInputs()
        canonical.map { pasuk ->
            val text = PasukDisplaySpans.build(pasuk, inputs).joinToString("") { it.text }
            "${Gematria.toLetters(pasuk.pasukNum)} $text"
        }
    }

private fun recordingFor(canonical: List<Pasuk>): RecitationTrack {
    val words = canonical.flatMap { pasuk ->
        pasuk.segments.mapIndexedNotNull { index, segment ->
            if (segment.type == PasukSegment.Type.QRI && segment.value.any { it in 'א'..'ת' }) {
                RecitationWord(pasuk.pasukNum, index + 1, segment.value)
            } else {
                null
            }
        }
    }.mapIndexed { index, word ->
        word.copy(startMs = index * WORD_INTERVAL_MS, endMs = (index + 1) * WORD_INTERVAL_MS)
    }
    assertTrue(words.isNotEmpty())
    val text = words.joinToString("\n") { "${it.pasuk}:${it.segment}:${it.text}" }
    val perekId = canonical.first().perekId
    return RecitationTrack(
        perekId = perekId,
        audioUrl = "https://example.org/recordings/${perekId}_record.mp3",
        audioSha256 = "0".repeat(64),
        textSha256 = sha256Hex(text.toByteArray()),
        durationMs = words.size * WORD_INTERVAL_MS,
        alignmentStatus = ALIGNMENT_READY,
        words = words,
    ).also { it.validate() }
}
