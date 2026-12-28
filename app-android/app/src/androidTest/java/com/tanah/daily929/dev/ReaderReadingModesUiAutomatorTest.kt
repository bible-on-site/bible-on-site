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
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import com.tanah.daily929.dev.reader.ui.PerekReaderController
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.recitation.RecitationRange
import com.tanah.daily929.dev.recitation.RecitationTrack
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
    fun shnayimMikraRepeatsEveryPasukAndBothCopiesPlayTheSameSelection() {
        harness.assumeProductShellLane()
        harness.launchReader(perekId = BERESHIT)
        device.awaitReadingModeLayout()
        val surface = instrumentation.readingModeSurface()
        val single = instrumentation.readingModeRows(surface)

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
        assertFalse("second copy must be visible", repeated.bounds.isEmpty)

        val canonical = instrumentation.canonicalPesukim(surface)
        val audio = ReadingModePlayback(instrumentation, surface, canonical)
        try {
            val firstPlayback = selectAndPlayCopy(surface, audio, copyIndex = 0)
            val secondPlayback = selectAndPlayCopy(surface, audio, copyIndex = 1)
            assertEquals(listOf(checkNotNull(audio.track.pasukRange(first.number))), firstPlayback)
            assertEquals(firstPlayback, secondPlayback)
        } finally {
            audio.close()
        }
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
        val recording = readingModeRecording(canonical)
        try {
            device.chooseReadingMode(By.text("משולב"))
            val combined = device.readVisibleChapter(surface, canonical)
            device.chooseReadingMode(By.text("טעם תחתון"), By.textContains(TACHTON_ANOCHI))
            val tachton = device.readVisibleChapter(surface, canonical)
            instrumentation.assertCanonicalRecording(surface, canonical, recording)

            device.chooseReadingMode(By.text("טעם עליון"), By.textContains(ELYON_ANOCHI))
            val elyon = device.readVisibleChapter(surface, canonical)
            instrumentation.assertCanonicalRecording(surface, canonical, recording)
            assertEquals(SHEMOT_CHANGED_PESUKIM, tachton.keys.filter { tachton[it] != elyon[it] }.toSet())
            assertTrue(tachton.getValue(2).contains(TACHTON_ANOCHI))
            assertFalse(tachton.getValue(2).contains(ELYON_ANOCHI))
            assertTrue(elyon.getValue(2).contains(ELYON_ANOCHI))
            assertFalse(elyon.getValue(2).contains(TACHTON_ANOCHI))
            for (number in combined.keys - SHEMOT_PASSAGE) {
                assertEquals("tachton changed pasuk $number", combined[number], tachton[number])
                assertEquals("elyon changed pasuk $number", combined[number], elyon[number])
            }

            device.chooseReadingMode(By.text("משולב"), By.text(combined.getValue(2)))
            assertEquals(combined, device.readVisibleChapter(surface, canonical))
        } finally {
            instrumentation.runOnMainSync { surface.controller.modes.applyTaamimMode(originalMode) }
        }
    }

    private fun selectAndPlayCopy(
        surface: PerekReaderSurface,
        audio: ReadingModePlayback,
        copyIndex: Int,
    ): List<RecitationRange> {
        device.awaitReadingModeLayout()
        val row = instrumentation.readingModeRows(surface)[copyIndex]
        assertFalse("copy $copyIndex must be visible", row.bounds.isEmpty)
        val x = row.bounds.centerX()
        val y = row.bounds.centerY()
        assertTrue(device.swipe(x, y, x, y, LONG_PRESS_STEPS))
        assertTrue(harness.waitForResource("SelectionCountLabel"))
        assertEquals(setOf(1), instrumentation.onUi { surface.controller.selectedPasukNums.toSet() })
        val played = audio.playSelection()
        device.awaitReadingModeLayout()
        val otherCopy = instrumentation.readingModeRows(surface)[1 - copyIndex].bounds
        assertFalse("other copy must be visible", otherCopy.isEmpty)
        assertTrue(device.click(otherCopy.centerX(), otherCopy.centerY()))
        assertTrue(harness.waitUntilGone("SelectionCountLabel"))
        assertTrue(instrumentation.onUi { surface.controller.selectedPasukNums.isEmpty() })
        return played
    }

    private fun UiDevice.readVisibleChapter(surface: PerekReaderSurface, canonical: List<Pasuk>): Map<Int, String> {
        val prefixes = canonical.associate { "${Gematria.toLetters(it.pasukNum)} " to it.pasukNum }
        val texts = mutableMapOf<Int, String>()
        for (number in prefixes.values) {
            if (number in texts) continue
            val selector = readerId(PASUK_TEXT).textStartsWith("${Gematria.toLetters(number)} ")
            if (!hasObject(selector)) instrumentation.scrollReadingModePage(surface, number)
            assertTrue("pasuk $number not visible", wait(Until.hasObject(selector), ADAPTIVE_CONTENT_TIMEOUT_MS))
            awaitReadingModeLayout()
            for (row in findObjects(readerId(PASUK_TEXT))) {
                val text = row.text ?: continue
                prefixes["${text.substringBefore(' ')} "]?.let { texts[it] = text }
            }
            assertTrue("pasuk $number missing from accessibility text", number in texts)
        }
        instrumentation.scrollReadingModePage(surface, 1)
        assertTrue(wait(Until.hasObject(readerId(PASUK_TEXT).textStartsWith("א ")), ADAPTIVE_CONTENT_TIMEOUT_MS))
        awaitReadingModeLayout()
        instrumentation.runOnMainSync { surface.navigation.showChrome(true) }
        assertTrue(wait(Until.hasObject(readerId(READER_MENU)), ADAPTIVE_INTERACTION_TIMEOUT_MS))
        awaitReadingModeLayout()
        return texts
    }

    private fun UiDevice.chooseReadingMode(choice: BySelector, changedText: BySelector? = null) {
        checkNotNull(findObject(readerId(READER_MENU))).click()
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
private val SHEMOT_CHANGED_PESUKIM = setOf(2, 3, 4, 5, 6, 8, 9, 10, 13)
private const val LONG_PRESS_STEPS = 130
private const val PASUK_TEXT = "PasukText"
private const val READER_MENU = "ReaderMenuButton"
private const val TACHTON_ANOCHI = "אָֽנֹכִי֙"
private const val ELYON_ANOCHI = "אָֽנֹכִ֖י"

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

private fun Instrumentation.scrollReadingModePage(surface: PerekReaderSurface, number: Int) = runOnMainSync {
    (surface.carousel.currentPage() as PerekPageContentView).scrollToPasuk(number)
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
