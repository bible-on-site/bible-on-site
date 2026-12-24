package com.tanah.daily929.dev.reader.text

import com.tanah.daily929.dev.content.repositoryFile
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import java.text.Normalizer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Display-pipeline contract coverage: taamim variant lookup over the real
 * bundled mapping, display-span structure, and tikkun word-flow composition.
 * Golden segment fixtures are hand-built; the variant mapping is the real
 * shared `aseret-hadibrot.json`.
 */
class TextTransformsTest {

    private fun nfc(text: String): String = Normalizer.normalize(text, Normalizer.Form.NFC)

    private fun loadTable(): TaamimVariantsTable {
        val file = repositoryFile("web/shared/taamim/aseret-hadibrot.json")
        return file.inputStream().use { TaamimVariantsTable.load(it) }
    }

    /** Tachton/Elyon display values resolve at canonical coordinates; Meshulav keeps canonical. */
    @Test
    fun `variant lookup resolves by canonical coordinate`() {
        val table = loadTable()
        // First mapped segment: perek 70 pasuk 2 segment 1.
        val canonical = "אָֽנֹכִי־יְהֹוָה֙"
        val tachton = table.displayValue(70, 2, 1, canonical, TaamimMode.TACHTON)
        assertEquals(nfc("אָֽנֹכִי֙"), nfc(tachton))
        val elyon = table.displayValue(70, 2, 1, canonical, TaamimMode.ELYON)
        assertEquals(nfc("אָֽנֹכִ֖י"), nfc(elyon))
        // Meshulav is always canonical.
        assertEquals(canonical, table.displayValue(70, 2, 1, canonical, TaamimMode.MESHULAV))
        // Unmapped coordinates and perakim pass through.
        assertEquals(canonical, table.displayValue(1, 1, 1, canonical, TaamimMode.TACHTON))
    }

    /** The passage geometry matches the spec: perek 70 pesukim 2-14, perek 158 pesukim 6-18. */
    @Test
    fun `passage overlap geometry matches the spec`() {
        assertTrue(TaamimPassages.isPassagePerek(70))
        assertTrue(TaamimPassages.isPassagePerek(158))
        assertFalse(TaamimPassages.isPassagePerek(1))
        assertTrue(TaamimPassages.rangeOverlapsPassage(70, 1, 70, 20))
        assertTrue(TaamimPassages.rangeOverlapsPassage(70, 14, 71, 1))
        assertFalse(TaamimPassages.rangeOverlapsPassage(70, 15, 70, 20))
        assertTrue(TaamimPassages.rangeOverlapsPassage(158, 6, 158, 18))
        assertFalse(TaamimPassages.rangeOverlapsPassage(158, 1, 158, 5))
    }

    /** A divergent qri/ktiv pair renders ktiv then the bracketed qri furniture. */
    @Test
    fun `divergent qri renders bracket furniture after the ktiv`() {
        val pasuk = Pasuk(
            perekId = 8,
            pasukNum = 17,
            text = "הוצא הַיְצֵא",
            segments = listOf(
                PasukSegment(PasukSegment.Type.KTIV, "הוצא", 1),
                PasukSegment(PasukSegment.Type.QRI, "הַיְצֵ֣א", -1),
            ),
        )
        val spans = PasukDisplaySpans.build(pasuk, PasukDisplayInputs(DivineNameMaskingOptions.DISABLED, null, TaamimMode.MESHULAV))
        val text = spans.joinToString("") { it.text }
        assertEquals(nfc("הוצא (קְרִי: הַיְצֵ֣א)"), nfc(text))
        // The bracket open/close carry qri color and the fixed furniture size.
        val open = spans.first { it.text == PasukDisplaySpans.QRI_OPEN }
        assertEquals(PasukSpanColor.QRI, open.color)
        assertEquals(PasukDisplaySpans.QRI_FURNITURE_SIZE_SP, open.fixedSizeSp)
        val close = spans.first { it.text == PasukDisplaySpans.QRI_CLOSE }
        assertEquals(PasukSpanColor.QRI, close.color)
    }

    /** Parsha markers render in the masora tint with surrounding spaces and no join spacing. */
    @Test
    fun `parsha markers render bold in masora tint`() {
        val pasuk = Pasuk(
            perekId = 1,
            pasukNum = 5,
            text = "וַיְהִי־עֶרֶב",
            segments = listOf(
                PasukSegment(PasukSegment.Type.QRI, "וַיְהִי־עֶרֶב", null),
                PasukSegment(PasukSegment.Type.PTUHA, "", null),
                PasukSegment(PasukSegment.Type.QRI, "וַיְהִי־בֹקֶר", null),
            ),
        )
        val spans = PasukDisplaySpans.build(pasuk, PasukDisplayInputs(DivineNameMaskingOptions.DISABLED, null, TaamimMode.MESHULAV))
        val marker = spans.first { it.text == " {פ} " }
        assertEquals(PasukSpanColor.MASORA_MARK, marker.color)
        assertTrue(marker.bold)
    }

    /** Maqaf-terminated segments suppress the join space exactly like the reference. */
    @Test
    fun `maqaf-terminated segments suppress the join space`() {
        val pasuk = Pasuk(
            perekId = 1,
            pasukNum = 1,
            text = "כָּל־הַחַיָּה",
            segments = listOf(
                PasukSegment(PasukSegment.Type.QRI, "כָּל־", null),
                PasukSegment(PasukSegment.Type.QRI, "הַחַיָּה", null),
            ),
        )
        val spans = PasukDisplaySpans.build(pasuk, PasukDisplayInputs(DivineNameMaskingOptions.DISABLED, null, TaamimMode.MESHULAV))
        val text = spans.joinToString("") { it.text }
        assertEquals(nfc("כָּל־הַחַיָּה"), nfc(text))
    }
}
