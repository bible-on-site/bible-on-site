package com.tanah.daily929.dev.shell.parasha

import com.tanah.daily929.dev.parasha.ParashaDisplayRow
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.TaamimMode
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Parasha selection, its copy body and its canonical website link (sharing AC-3 and AC-4). */
class ParashaSelectionTest {
    private val inputs = PasukDisplayInputs(DivineNameMaskingOptions.DISABLED, null, TaamimMode.MESHULAV)
    private val torah = row(perekId = 1, number = 2, scope = null)
    private val sefaradi = row(perekId = 380, number = 5, scope = "haftara-sefaradi")
    private val ashkenazi = row(perekId = 380, number = 5, scope = "haftara-ashkenazi")
    private val rows = listOf(torah, sefaradi, ashkenazi)

    /** Selection reads in rendered order with each pasuk once. */
    @Test
    fun `selection reads in rendered order with each pasuk once`() {
        val selection = ParashaSelection()
        selection.toggle(ashkenazi)
        selection.toggle(torah)

        assertEquals(2, selection.count)
        assertTrue(sefaradi in selection)
        assertEquals(listOf(torah, sefaradi), selection.selectedRows(rows))
    }

    /** The link anchors at the pressed occurrence. */
    @Test
    fun `the link anchors at the pressed occurrence`() {
        val selection = ParashaSelection()
        selection.toggle(ashkenazi)

        assertEquals(ashkenazi, selection.anchorRow(rows))
        selection.toggle(torah)
        assertEquals(torah, selection.anchorRow(rows))
    }

    /** Toggling another copy of a selected pasuk deselects it. */
    @Test
    fun `toggling another copy of a selected pasuk deselects it`() {
        val selection = ParashaSelection()
        selection.toggle(sefaradi)
        selection.toggle(ashkenazi)

        assertFalse(selection.isActive)
        assertNull(selection.anchorRow(rows))
    }

    /** Only a new unit or haftara custom drops the selection. */
    @Test
    fun `only a new unit or haftara custom drops the selection`() {
        val selection = ParashaSelection()
        selection.bind(1, "all")
        selection.toggle(torah)

        selection.bind(1, "all")
        assertTrue(selection.isActive)
        selection.bind(1, "temani")
        assertFalse(selection.isActive)
        selection.toggle(torah)
        selection.bind(2, "temani")
        assertFalse(selection.isActive)
    }

    /** Copy text names the parasha and the source of every pasuk. */
    @Test
    fun `copy text names the parasha and the source of every pasuk`() {
        val text = parashaSelectionText("פרשת בראשית", listOf(torah, sefaradi), inputs) {
            if (it == 1) "בראשית א" else "ישעיהו מב"
        }

        val expected = """
            פרשת בראשית

            בראשית א ב. טקסט 1
            ישעיהו מב ה. טקסט 380
        """.trimIndent()
        assertEquals(expected, text)
        assertEquals("", parashaSelectionText("פרשת בראשית", emptyList(), inputs) { "" })
    }

    /** Torah link carries canonical coordinates under the encoded unit path. */
    @Test
    fun `torah link carries canonical coordinates under the encoded unit path`() {
        assertEquals(
            "https://תנך.co.il/פרשה/%D7%9C%D7%9A-%D7%9C%D7%9A#pasuk-1-2",
            parashaSelectionUrl("לך-לך", torah),
        )
    }

    /** Haftara link keeps its own sefer coordinates and variant scope. */
    @Test
    fun `haftara link keeps its own sefer coordinates and variant scope`() {
        assertEquals(
            "https://תנך.co.il/פרשה/%D7%A0%D7%97#pasuk-380-5-haftara-sefaradi",
            parashaSelectionUrl("נח", sefaradi),
        )
    }

    /** A missing slug falls back to the perek link and no anchor shares no link. */
    @Test
    fun `a missing slug falls back to the perek link and no anchor shares no link`() {
        assertEquals("https://תנך.co.il/929/380#pasuk-5", parashaSelectionUrl(" ", sefaradi))
        assertEquals("", parashaSelectionUrl("נח", null))
    }

    private fun row(perekId: Int, number: Int, scope: String?): ParashaDisplayRow.PasukRow {
        val text = "טקסט $perekId"
        val pasuk = Pasuk(perekId, number, text, listOf(PasukSegment(PasukSegment.Type.KTIV, text, null)))
        return ParashaDisplayRow.PasukRow("$scope-$perekId-$number", perekId, pasuk, scope)
    }
}
