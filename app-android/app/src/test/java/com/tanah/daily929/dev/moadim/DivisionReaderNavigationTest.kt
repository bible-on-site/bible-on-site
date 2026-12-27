package com.tanah.daily929.dev.moadim

import com.tanah.daily929.dev.shell.DivisionStep
import com.tanah.daily929.dev.shell.divisionNeighbor
import com.tanah.daily929.dev.shell.rtlDivisionStep
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Navigation shared by the division readers. */
class DivisionReaderNavigationTest {
    /** Only an intentional RTL swipe produces a step. */
    @Test
    fun `RTL swipe right advances and swipe left goes back`() {
        assertEquals(DivisionStep.NEXT, rtlDivisionStep(48f, 48f))
        assertEquals(DivisionStep.PREVIOUS, rtlDivisionStep(-48f, 48f))
        assertNull(rtlDivisionStep(47f, 48f))
        assertNull(rtlDivisionStep(-10f, 48f))
        assertNull(rtlDivisionStep(0f, 48f))
    }

    /** Reader movement stops at the ends and ignores missing units. */
    @Test
    fun `steps by position without wrapping or treating the missing index as the first item`() {
        val units = listOf(4, 11, 29)
        assertEquals(29, units.divisionNeighbor(1, DivisionStep.NEXT))
        assertEquals(4, units.divisionNeighbor(1, DivisionStep.PREVIOUS))
        assertNull(units.divisionNeighbor(0, DivisionStep.PREVIOUS))
        assertNull(units.divisionNeighbor(2, DivisionStep.NEXT))
        assertNull(units.divisionNeighbor(-1, DivisionStep.NEXT))
        assertNull(emptyList<Int>().divisionNeighbor(0, DivisionStep.NEXT))
    }

    /** Navigation follows the same visible annual order as the catalogue. */
    @Test
    fun `adjacent moadim use published annual order and exclude unknown slugs`() {
        val early = Moed(11, "pesach", "פסח", annualOrder = 0, published = true)
        val middle = Moed(22, "shavuot", "שבועות", annualOrder = 2, published = true)
        val late = Moed(33, "sukkot", "סוכות", annualOrder = 3, published = true)
        val hidden = Moed(44, "hidden", "לא פורסם", annualOrder = 1, published = false)
        val catalogue = MoadimCatalogue(listOf(middle, late, hidden, early))
        assertEquals(early, catalogue.neighbor(middle.slug, DivisionStep.PREVIOUS))
        assertEquals(late, catalogue.neighbor(middle.slug, DivisionStep.NEXT))
        assertNull(catalogue.neighbor(late.slug, DivisionStep.NEXT))
        assertNull(catalogue.neighbor(hidden.slug, DivisionStep.NEXT))
    }
}
