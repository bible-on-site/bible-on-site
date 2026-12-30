package com.tanah.daily929.dev.reader.perushim

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Selection cap, reconciliation, search revelation and copy contracts of the commentary picker. */
internal class PerushimSelectionLogicTest {

    @Test
    fun `selection cap refuses additions and keeps removals enabled`() {
        val checked = listOf(100, 20)
        assertEquals(listOf(100, 20, 30), PerushimSelectionPolicy.toggle(checked, 30, 3))
        assertEquals(checked, PerushimSelectionPolicy.toggle(checked, 40, 2))
        assertEquals(listOf(20), PerushimSelectionPolicy.toggle(checked, 100, 2))
        assertFalse(PerushimSelectionPolicy.rowEnabled(checked, 40, 2))
        assertTrue(PerushimSelectionPolicy.rowEnabled(checked, 100, 2))
    }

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

    @Test
    fun `reconciliation drops unavailable ids and trims into the cap`() {
        assertEquals(
            listOf(20, 30),
            PerushimSelectionPolicy.reconcile(listOf(10, 20, 30, 40), listOf(20, 30, 40), 2),
        )
    }

    @Test
    fun `selection copy matches the reference strings exactly`() {
        assertEquals("נבחרו 3 מתוך 5", PerushimSelectionPolicy.selectionStatus(3, 5))
        assertEquals(
            "ניתן להציג עד 5 פירושים על הפרק. ניתן לשנות בהעדפות.",
            PerushimSelectionPolicy.limitMessage(5),
        )
    }

}
