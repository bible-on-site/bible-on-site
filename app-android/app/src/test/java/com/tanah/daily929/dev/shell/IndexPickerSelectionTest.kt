package com.tanah.daily929.dev.shell

import androidx.compose.ui.graphics.Color
import com.tanah.daily929.dev.catalog.CatalogPerek
import com.tanah.daily929.dev.catalog.PerekCatalog
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val BERESHIT = "בראשית"
private const val SHMUEL = "שמואל"

/** Cascading selection rules of the three-column perek index picker. */
class IndexPickerSelectionTest {
    /** Opening without a current perek starts with no selected column value. */
    @Test
    fun `opening without a current perek starts unselected`() {
        val selection = initialIndexPickerSelection(catalog(), currentPerekId = null)

        assertNull(selection.selectedGroup)
        assertNull(selection.selectedSeferKey)
        assertNull(selection.selectedPerekId)
        assertTrue(selection.visiblePerakim.isEmpty())
    }

    /** Selecting a group auto-selects its first sefer and first perek. */
    @Test
    fun `group selection cascades to the first sefer and perek`() {
        val selection = pickerSelectionForGroup(catalog(), SeferGroup.TORAH)

        assertEquals(SeferGroup.TORAH, selection.selectedGroup)
        assertEquals(1, selection.selectedSeferKey)
        assertEquals(1, selection.selectedPerekId)
        assertEquals(listOf(1, 2), selection.visiblePerakim.map { it.perekId })
    }

    /** A current split-book perek preselects its whole cascade. */
    @Test
    fun `current split-book perek preselects group sefer and perek`() {
        val selection = initialIndexPickerSelection(catalog(), currentPerekId = 11)

        assertEquals(SeferGroup.NEVIIM, selection.selectedGroup)
        assertEquals(10, selection.selectedSeferKey)
        assertEquals(11, selection.selectedPerekId)
        assertEquals(listOf(10, 11, 12), selection.visiblePerakim.map { it.perekId })
    }

    /** An absent perek cannot manufacture a partial selection. */
    @Test
    fun `missing current perek leaves the picker unselected`() {
        val selection = initialIndexPickerSelection(catalog(), currentPerekId = 999)

        assertNull(selection.selectedGroup)
        assertNull(selection.selectedSeferKey)
        assertNull(selection.selectedPerekId)
    }

    /** The three columns, selection, border and actions use the exact MAUI palette. */
    @Test
    fun `picker palette follows the reference colors in both themes`() {
        val light = indexPickerPalette(dark = false)
        assertEquals(Color(0xFF1552AC), light.brand)
        assertEquals(Color(0xFF1552AC), light.border)
        assertEquals(Color(0xFFF5F5F5), light.columnSurface)
        assertEquals(Color.White, light.actionSurface)
        assertEquals(Color(0xFF1552AC), light.actionInk)
        assertEquals(Color(0xFFE3E7ED), light.actionStroke)
        assertEquals(Color(0xFF919191), light.arrow)

        val dark = indexPickerPalette(dark = true)
        assertEquals(Color(0xFF1552AC), dark.brand)
        assertEquals(Color(0xFFAACBFF), dark.border)
        assertEquals(Color(0xFF2D2D2D), dark.columnSurface)
        assertEquals(Color(0xFF243C5D), dark.actionSurface)
        assertEquals(Color(0xFFAACBFF), dark.actionInk)
        assertEquals(Color(0xFF334B6C), dark.actionStroke)
        assertEquals(Color(0xFF919191), dark.arrow)
    }

    private fun catalog(): PerekCatalog = PerekCatalog(
        listOf(
            perek(1, seferId = 1, seferName = BERESHIT, number = 1),
            perek(2, seferId = 1, seferName = BERESHIT, number = 2),
            perek(10, seferId = 6, seferName = SHMUEL, number = 1, additional = 1),
            perek(11, seferId = 6, seferName = SHMUEL, number = 1, additional = 2),
            perek(12, seferId = 6, seferName = SHMUEL, number = 2, additional = 2),
        ).associateBy { it.perekId },
    )

    private fun perek(
        id: Int,
        seferId: Int,
        seferName: String,
        number: Int,
        additional: Int? = null,
    ) = CatalogPerek(
        perekId = id,
        seferId = seferId,
        seferName = seferName,
        perekNumber = number,
        additional = additional,
        header = "",
        pasukCount = 1,
    )
}

/** The shell preselection target falls back exactly like the reference home picker. */
class PickerTargetPerekTest {
    /** A live reader wins over every home-side fallback. */
    @Test
    fun `reader perek wins over featured and first`() {
        assertEquals(11, pickerTargetPerekId(readerPerekId = 11, featuredPerekId = 5))
    }

    /** Without a reader the featured home perek preselects the cascade. */
    @Test
    fun `featured perek is the home fallback`() {
        assertEquals(5, pickerTargetPerekId(readerPerekId = null, featuredPerekId = 5))
    }

    /** Unresolved or invalid inputs never open the picker empty-handed. */
    @Test
    fun `missing inputs fall back to the first perek`() {
        assertEquals(1, pickerTargetPerekId(readerPerekId = null, featuredPerekId = null))
        assertEquals(1, pickerTargetPerekId(readerPerekId = 0, featuredPerekId = -3))
    }
}
