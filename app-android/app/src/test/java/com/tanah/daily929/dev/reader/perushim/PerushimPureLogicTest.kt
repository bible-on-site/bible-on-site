package com.tanah.daily929.dev.reader.perushim

import com.tanah.daily929.dev.search.SearchText

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Pure selection, search-normalization, reading-time, and generation arbitration contracts. */
class PerushimPureLogicTest {

    /** Toggling adds and removes ids while a full cap refuses additions without mutation. */
    @Test
    fun `selection cap refuses additions and keeps removals enabled`() {
        val checked = listOf(100, 20)
        assertEquals(listOf(100, 20, 30), PerushimSelectionPolicy.toggle(checked, 30, 3))
        assertEquals(checked, PerushimSelectionPolicy.toggle(checked, 40, 2))
        assertEquals(listOf(20), PerushimSelectionPolicy.toggle(checked, 100, 2))
        assertFalse(PerushimSelectionPolicy.rowEnabled(checked, 40, 2))
        assertTrue(PerushimSelectionPolicy.rowEnabled(checked, 100, 2))
    }

    /** Search revelation preserves an already-visible hit and evicts only the selection tail at a full cap. */
    @Test
    fun `search revelation makes room without disturbing a visible hit`() {
        assertEquals(
            listOf(100, 20, 30),
            PerushimSelectionPolicy.showForSearch(listOf(100, 20, 30), 30, 3),
        )
        assertEquals(
            listOf(100, 20, 40),
            PerushimSelectionPolicy.showForSearch(listOf(100, 20, 30), 40, 3),
        )
        assertEquals(
            listOf(100, 20, 40),
            PerushimSelectionPolicy.showForSearch(listOf(100, 20), 40, 3),
        )
    }

    /** Reconciliation drops unavailable ids first and then trims into the cap in existing order. */
    @Test
    fun `reconciliation drops unavailable ids and trims into the cap`() {
        assertEquals(
            listOf(20, 30),
            PerushimSelectionPolicy.reconcile(listOf(10, 20, 30, 40), listOf(20, 30, 40), 2),
        )
    }

    /** Exact sheet copy remains migration-critical. */
    @Test
    fun `selection copy matches the reference strings exactly`() {
        assertEquals("נבחרו 3 מתוך 5", PerushimSelectionPolicy.selectionStatus(3, 5))
        assertEquals(
            "ניתן להציג עד 5 פירושים על הפרק. ניתן לשנות בהעדפות.",
            PerushimSelectionPolicy.limitMessage(5),
        )
    }

    /** Sheet filtering preserves catalog order and exact empty-state precedence. */
    @Test
    fun `sheet filtering and empty messages follow reference precedence`() {
        val perushim = listOf(
            Perush(20, "אונקלוס", 1),
            Perush(100, "רש\"י", 2),
        )
        assertEquals(perushim, PerushimSheetLogic.filter(perushim, ""))
        assertEquals(listOf(perushim[1]), PerushimSheetLogic.filter(perushim, "רַשׁ״י"))
        assertEquals(
            "לא נמצאו פירושים תואמים",
            PerushimSheetLogic.emptyMessage(input(perushim, "missing"), 0),
        )
        assertEquals(
            "אין קטלוג פירושים",
            PerushimSheetLogic.emptyMessage(input(perushim, "", catalog = false), 0),
        )
        assertEquals(
            "טוען פירושים...",
            PerushimSheetLogic.emptyMessage(
                input(perushim, "", availability = PerushimNotesAvailability.PENDING_MATERIALIZATION),
                0,
            ),
        )
        assertEquals(
            "להוריד פירושים",
            PerushimSheetLogic.emptyMessage(
                input(emptyList(), "", availability = PerushimNotesAvailability.REMOVED_BY_USER),
                0,
            ),
        )
        assertEquals(
            "להוריד פירושים",
            PerushimSheetLogic.emptyMessage(
                input(emptyList(), "רשי", availability = PerushimNotesAvailability.MISSING),
                0,
            ),
        )
        assertEquals(
            "אין פרשנות לפרק זה",
            PerushimSheetLogic.emptyMessage(
                input(emptyList(), "", availability = PerushimNotesAvailability.AVAILABLE),
                0,
            ),
        )
    }

    private fun input(
        perushim: List<Perush>,
        query: String,
        catalog: Boolean = true,
        availability: PerushimNotesAvailability = PerushimNotesAvailability.AVAILABLE,
    ): PerushimSheetInput = PerushimSheetInput(catalog, availability, perushim, query)

    /** Search normalization strips teamim, geresh variants, punctuation, and case while folding spaces. */
    @Test
    fun `search normalization strips marks quotes punctuation and case`() {
        assertEquals("רשי שלמה יצחקי", SearchText.normalize("  רַשׁ״י, שלמה   יצחקי  "))
        assertEquals("rashi 929", SearchText.normalize("RASHI — 929"))
        assertEquals("אבן עזרא", SearchText.normalize("אבן־עזרא"))
    }

    /** Download affordances require a usable catalog exactly like the reference sheet. */
    @Test
    fun `download state requires catalog availability`() {
        assertFalse(
            PerushimReaderSnapshot(
                catalogAvailable = false,
                notesAvailability = PerushimNotesAvailability.MISSING,
            ).showDownloadState,
        )
        assertTrue(
            PerushimReaderSnapshot(
                catalogAvailable = true,
                notesAvailability = PerushimNotesAvailability.MISSING,
            ).showDownloadState,
        )
        assertFalse(
            PerushimReaderSnapshot(
                catalogAvailable = true,
                notesAvailability = PerushimNotesAvailability.PENDING_MATERIALIZATION,
            ).showDownloadState,
        )
    }

    /** Reading-time badges distinguish unknown, verified-empty, sub-minute, one minute, and rounded minutes. */
    @Test
    fun `reading time badge follows the reference formatting policy`() {
        assertNull(ReadingTimeFormatter.formatReadingTimeLabel(null))
        assertNull(ReadingTimeFormatter.formatReadingTimeLabel(0))
        assertEquals("זמן קריאה משוער: פחות מדקה", ReadingTimeFormatter.formatReadingTimeLabel(59))
        assertEquals("זמן קריאה משוער: דקה", ReadingTimeFormatter.formatReadingTimeLabel(60))
        assertEquals("זמן קריאה משוער: 2 דקות", ReadingTimeFormatter.formatReadingTimeLabel(61))
    }

    /** A newer generation retires older loads even when both target the same perek. */
    @Test
    fun `load gate retires same-perek stale generations`() {
        val gate = PerushimLoadGate()
        val first = gate.beginLoad(42)
        val second = gate.beginLoad(42)
        assertFalse(gate.isCurrent(first, 42))
        assertTrue(gate.isCurrent(second, 42))
    }

    /** Rapid perek swipes retire cross-perek publications and explicit invalidation retires all. */
    @Test
    fun `load gate retires cross-perek and invalidated generations`() {
        val gate = PerushimLoadGate()
        val first = gate.beginLoad(42)
        val second = gate.beginLoad(43)
        assertFalse(gate.isCurrent(first, 42))
        assertTrue(gate.isCurrent(second, 43))
        gate.invalidate()
        assertFalse(gate.isCurrent(second, 43))
    }
}
