package com.tanah.daily929.dev.shell

import androidx.compose.foundation.lazy.LazyListState
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.parasha.ParashaDisplayRow
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.reader.text.TikkunKorimTextBuilder
import com.tanah.daily929.dev.reader.text.TikkunWord
import com.tanah.daily929.dev.reader.text.TikkunWordKind
import com.tanah.daily929.dev.shell.parasha.ParashaReadingModes
import com.tanah.daily929.dev.shell.parasha.ParashaReadingRow
import com.tanah.daily929.dev.shell.parasha.ParashaTikkunRun
import com.tanah.daily929.dev.shell.parasha.parashaDisplayInputs
import com.tanah.daily929.dev.shell.parasha.parashaReadingRows
import com.tanah.daily929.dev.shell.parasha.parashaTikkunWordText
import com.tanah.daily929.dev.shell.parasha.restoreParashaRepeatAnchor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** Reading-mode projections and the lifetime of a Parasha visit. */
class ParashaReadingModesTest {
    /** Only pesukim repeat and the original row identities stay stable when the mode changes. */
    @Test
    fun doublesOnlyPesukimWithDistinctStableKeys() {
        val verse = ParashaDisplayRow.PasukRow("pasuk-torah-1-1", 1, testPasuk, readingScope = null)
        val header = ParashaDisplayRow.SectionHeader("torah", "תורה", isHaftara = false)
        val haftara = ParashaDisplayRow.SectionHeader("haftara", "הפטרה", isHaftara = true)
        val haftaraVerse = verse.copy(key = "pasuk-haftara-1-1", readingScope = "haftara")
        val rows = listOf(header, verse, haftara, haftaraVerse)
        val modes = ParashaReadingModes()

        assertEquals(rows.map { ParashaReadingRow(it) }, parashaReadingRows(rows, modes.shnayimMikraEnabled))
        modes.toggleShnayimMikra()
        val repeated = parashaReadingRows(rows, modes.shnayimMikraEnabled)
        assertEquals(
            listOf(
                header.key, verse.key, "${verse.key}-repeat",
                haftara.key, haftaraVerse.key, "${haftaraVerse.key}-repeat",
            ),
            repeated.map { it.key },
        )
        assertEquals(
            listOf(verse, haftaraVerse),
            repeated.filterIsInstance<ParashaReadingRow>().filter { it.showPasukNumber }.map { it.row },
        )
        assertTrue(parashaReadingRows(emptyList(), modes.shnayimMikraEnabled).isEmpty())
        modes.toggleShnayimMikra()
        assertEquals(rows.map { ParashaReadingRow(it) }, parashaReadingRows(rows, modes.shnayimMikraEnabled))
    }

    /** Removing the visible repeated row anchors to the same pasuk with the same offset. */
    @Test
    fun reanchorsRepeatedCopyToItsCanonicalRow() {
        val verse = ParashaDisplayRow.PasukRow("earlier", 1, testPasuk, readingScope = null)
        val target = verse.copy(key = "current")
        val rows = listOf(verse, target, verse.copy(key = "later"), verse.copy(key = "last"))
        val repeated = parashaReadingRows(rows, repeatPesukim = true)
        val state = LazyListState(firstVisibleItemIndex = 3, firstVisibleItemScrollOffset = 12)

        restoreParashaRepeatAnchor(state, repeated, emptyList())
        assertEquals(3, state.firstVisibleItemIndex)
        restoreParashaRepeatAnchor(state, repeated, rows)
        assertEquals(1, state.firstVisibleItemIndex)
        assertEquals(12, state.firstVisibleItemScrollOffset)
        assertEquals(target.key, parashaReadingRows(rows, repeatPesukim = false)[state.firstVisibleItemIndex].key)
    }

    /** Ordinary rows already keep their Compose key, so no explicit scroll is requested. */
    @Test
    fun leavesOrdinaryRowAnchoringToTheLazyList() {
        val verse = ParashaDisplayRow.PasukRow("initial", 1, testPasuk, readingScope = null)
        val rows = listOf(verse, verse.copy(key = "following"))
        val state = LazyListState(firstVisibleItemIndex = 2, firstVisibleItemScrollOffset = 12)

        restoreParashaRepeatAnchor(state, parashaReadingRows(rows, repeatPesukim = true), rows)
        assertEquals(2, state.firstVisibleItemIndex)
        assertEquals(12, state.firstVisibleItemScrollOffset)
    }

    /** Adjacent pesukim flow inline until a heading or aliyah interrupts them. */
    @Test
    fun groupsConsecutivePesukimIntoTikkunRuns() {
        val first = Pasuk(
            1, 1, FIRST_WORD,
            testPasuk.segments + PasukSegment(PasukSegment.Type.STUMA, "", null),
        )
        val second = Pasuk(1, 2, "וְהָאָרֶץ", listOf(PasukSegment(PasukSegment.Type.QRI, "וְהָאָרֶץ", null)))
        val verse = ParashaDisplayRow.PasukRow("first", 1, first, readingScope = null)
        val following = verse.copy(key = "second", pasuk = second)
        val header = ParashaDisplayRow.PerekHeader("perek", 1, "בראשית א")
        val aliyah = ParashaDisplayRow.AliyahMarker("aliyah", "שני")
        val last = verse.copy(key = "last")
        val rows = listOf(header, verse, following, aliyah, last)
        val items = parashaReadingRows(rows, repeatPesukim = false, tikkunEnabled = true)
        assertEquals(
            listOf(
                ParashaReadingRow(header), ParashaTikkunRun(listOf(verse, following), false),
                ParashaReadingRow(aliyah), ParashaTikkunRun(listOf(last), false),
            ),
            items,
        )
        val words = items.filterIsInstance<ParashaTikkunRun>().first().words(parashaDisplayInputs(null))
        assertEquals(listOf("א", FIRST_WORD, "", "ב", second.text), words.map { it.text })
        assertEquals(TikkunWordKind.STUMA, words[2].kind)
        assertTrue(parashaReadingRows(emptyList(), repeatPesukim = false, tikkunEnabled = true).isEmpty())
    }

    /** Repetition in the continuous flow renders both copies under each single verse marker. */
    @Test
    fun repeatsTikkunPesukimWithoutRepeatingTheirMarkers() {
        val verse = ParashaDisplayRow.PasukRow("first", 1, testPasuk, readingScope = null)
        val run = parashaReadingRows(listOf(verse), repeatPesukim = true, tikkunEnabled = true)
            .filterIsInstance<ParashaTikkunRun>().single()
        val words = run.words(parashaDisplayInputs(null))
        assertEquals(listOf("א", FIRST_WORD, FIRST_WORD), words.map { it.text })
        assertEquals(listOf(null, 0, 1), words.map { it.copyIndex })
    }

    /** Marks can only be hidden in Tikkun Korim, and exiting restores the marked text. */
    @Test
    fun togglesTikkunMarksAndResetsOnExit() {
        val modes = ParashaReadingModes()
        val word = TikkunKorimTextBuilder.buildWords(
            listOf(testPasuk),
            repeatEachPasuk = false,
            inputs = parashaDisplayInputs(null),
            pasukNumeral = Int::toString,
        ).last()

        modes.toggleTikkunMarks()
        assertFalse(modes.tikkunMarksHidden)
        modes.toggleTikkunKorim()
        assertEquals(FIRST_WORD, parashaTikkunWordText(word, modes.tikkunMarksHidden))
        modes.toggleTikkunMarks()
        assertEquals("בראשית", parashaTikkunWordText(word, modes.tikkunMarksHidden))
        assertEquals("\n", parashaTikkunWordText(TikkunWord.PTUHA_BREAK, modes.tikkunMarksHidden))
        assertEquals("\u2003\u2003\u2003", parashaTikkunWordText(TikkunWord.STUMA_GAP, modes.tikkunMarksHidden))
        modes.toggleTikkunMarks()
        assertEquals(FIRST_WORD, parashaTikkunWordText(word, modes.tikkunMarksHidden))
        modes.toggleTikkunMarks()
        modes.toggleTikkunKorim()
        assertFalse(modes.tikkunKorimEnabled)
        assertFalse(modes.tikkunMarksHidden)
        modes.toggleTikkunKorim()
        assertEquals(FIRST_WORD, parashaTikkunWordText(word, modes.tikkunMarksHidden))
    }

    /** Each choice reaches durable preferences and is read into rendering inputs. */
    @Test
    fun persistsAllTaamimModes() {
        val store = InMemoryPreferenceStore()
        val preferences = AppPreferences(store)
        val modes = ParashaReadingModes()
        for (mode in listOf(TaamimMode.TACHTON, TaamimMode.ELYON, TaamimMode.MESHULAV)) {
            modes.applyTaamimMode(preferences, mode)
            assertEquals(mode, parashaDisplayInputs(AppPreferences(store)).taamimMode)
        }
        store.putInt(AppPreferences.KEY_TAAMIM_MODE, -1)
        assertEquals(TaamimMode.MESHULAV, parashaDisplayInputs(preferences).taamimMode)
    }

    /** Replacing the route leaves modes intact even though each reader has its own scroll state. */
    @Test
    fun preservesModesAcrossUnitSwitchesWithinAVisit() {
        val store = InMemoryPreferenceStore()
        val shell = ShellState(store)
        val preferences = AppPreferences(store)
        val nav = shell.navigationModel
        nav.push(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PARASHA_LIST))
        nav.push(ShellRoute.ParashaReader(1))
        shell.retainListScrollFor(nav.stackSnapshot())
        val modes = shell.parashaScroll.readingModes
        modes.toggleShnayimMikra()
        modes.toggleTikkunKorim()
        modes.toggleTikkunMarks()
        modes.applyTaamimMode(preferences, TaamimMode.ELYON)

        for (unitId in listOf(2, 1, 13)) {
            nav.pop()
            shell.retainListScrollFor(nav.stackSnapshot())
            nav.push(ShellRoute.ParashaReader(unitId))
            shell.retainListScrollFor(nav.stackSnapshot())
            shell.parashaScroll.readerFor(unitId)
            assertSame(modes, shell.parashaScroll.readingModes)
            assertTrue(modes.shnayimMikraEnabled && modes.tikkunKorimEnabled && modes.tikkunMarksHidden)
            assertEquals(TaamimMode.ELYON, parashaDisplayInputs(preferences).taamimMode)
        }

        nav.navigateHome()
        shell.retainListScrollFor(nav.stackSnapshot())
        assertFalse(shell.parashaScroll.readingModes.shnayimMikraEnabled)
        assertFalse(shell.parashaScroll.readingModes.tikkunKorimEnabled)
        assertEquals(TaamimMode.ELYON, parashaDisplayInputs(preferences).taamimMode)
    }
}

private const val FIRST_WORD = "בְּרֵאשִׁ֖ית"
private val testPasuk = Pasuk(1, 1, FIRST_WORD, listOf(PasukSegment(PasukSegment.Type.QRI, FIRST_WORD, null)))
