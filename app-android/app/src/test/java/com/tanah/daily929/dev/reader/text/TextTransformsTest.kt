package com.tanah.daily929.dev.reader.text

import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.content.JdbcSqliteDatabase
import com.tanah.daily929.dev.content.repositoryFile
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.data.PesukimLoader
import java.text.Normalizer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test


private fun meshulavInputs(): PasukDisplayInputs = PasukDisplayInputs(
    DivineNameMaskingOptions.DISABLED,
    null,
    TaamimMode.MESHULAV,
)

/**
 * Display-pipeline contract coverage: taamim variant lookup over the real
 * bundled mapping, display-span structure, and tikkun word-flow composition.
 * Golden segment fixtures are hand-built; the variant mapping is the real
 * shared `aseret-hadibrot.json`.
 */
class TextTransformsTest {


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
            text = HOTZA_TEXT,
            segments = listOf(
                PasukSegment(PasukSegment.Type.KTIV, HOTZA_KTIV, 1),
                PasukSegment(PasukSegment.Type.QRI, HOTZA_QRI, -1),
            ),
        )
        val spans = PasukDisplaySpans.build(pasuk, meshulavInputs())
        val text = spans.joinToString("") { it.text }
        assertEquals(nfc("הוצא (קְרִי: הַיְצֵ֣א)"), nfc(text))
        // The bracket open/close carry qri color and the fixed furniture size.
        val open = spans.first { it.text == PasukDisplaySpans.QRI_OPEN }
        assertEquals(PasukSpanColor.QRI, open.color)
        assertEquals(PasukDisplaySpans.QRI_FURNITURE_SIZE_SP, open.fixedSizeSp)
        val close = spans.first { it.text == PasukDisplaySpans.QRI_CLOSE }
        assertEquals(PasukSpanColor.QRI, close.color)
    }

    /** Canonical ranges keep ktiv and divergent qri as ordered progression units in the rendered row. */
    @Test
    fun `canonical segment ranges track rendered ktiv and divergent qri positions`() {
        val pasuk = Pasuk(
            perekId = 8,
            pasukNum = 17,
            text = HOTZA_TEXT,
            segments = listOf(
                PasukSegment(PasukSegment.Type.KTIV, HOTZA_KTIV, 1),
                PasukSegment(PasukSegment.Type.QRI, HOTZA_QRI, -1),
            ),
        )
        val inputs = meshulavInputs()
        val rendered = PasukDisplaySpans.build(pasuk, inputs).joinToString("") { it.text }

        val ranges = PasukDisplaySpans.canonicalSegmentRanges(pasuk, inputs, rendered)

        assertEquals(listOf(1, 2), ranges.map { it.canonicalIndex })
        assertEquals(HOTZA_KTIV, rendered.substring(ranges[0].start, ranges[0].end))
        assertEquals(HOTZA_QRI, rendered.substring(ranges[1].start, ranges[1].end))
        assertTrue(ranges[0].end <= ranges[1].start)
    }

    /** Masking changes rendered letters but keeps every taam and vowel that fits, without moving canonical identity. */
    @Test
    fun `canonical segment ranges survive divine name masking`() {
        val pasuk = Pasuk(
            perekId = 1,
            pasukNum = 1,
            text = "וַיֹּאמֶר יְהוָ֑ה אֱלֹהִ֖ים",
            segments = listOf(
                PasukSegment(PasukSegment.Type.QRI, "וַיֹּאמֶר", null),
                PasukSegment(PasukSegment.Type.QRI, "יְהוָ֑ה", null),
                PasukSegment(PasukSegment.Type.QRI, "אֱלֹהִ֖ים", null),
            ),
        )
        val inputs = PasukDisplayInputs(MaskingTestSupport.enabled(), null, TaamimMode.MESHULAV)
        val rendered = PasukDisplaySpans.build(pasuk, inputs).joinToString("") { it.text }

        val ranges = PasukDisplaySpans.canonicalSegmentRanges(pasuk, inputs, rendered)

        assertEquals(listOf(1, 2, 3), ranges.map { it.canonicalIndex })
        assertEquals("וַיֹּאמֶר", rendered.substring(ranges[0].start, ranges[0].end))
        assertEquals("ה֑'", rendered.substring(ranges[1].start, ranges[1].end))
        assertEquals("אֱ-לֹהִ֖ים", rendered.substring(ranges[2].start, ranges[2].end))
    }

    /** A letter shared with parsha furniture still ranges only at its own canonical position. */
    @Test
    fun `canonical segment ranges never relocate scripture into parsha furniture`() {
        val pasuk = Pasuk(
            perekId = 1,
            pasukNum = 5,
            text = "א פ",
            segments = listOf(
                PasukSegment(PasukSegment.Type.QRI, "א", null),
                PasukSegment(PasukSegment.Type.PTUHA, "", null),
                PasukSegment(PasukSegment.Type.QRI, "פ", null),
            ),
        )
        val inputs = meshulavInputs()
        val rendered = PasukDisplaySpans.build(pasuk, inputs).joinToString("") { it.text }

        val ranges = PasukDisplaySpans.canonicalSegmentRanges(pasuk, inputs, rendered)

        assertEquals(listOf(1, 3), ranges.map { it.canonicalIndex })
        assertEquals(rendered.lastIndexOf('פ'), ranges[1].start)
        assertEquals("פ", rendered.substring(ranges[1].start, ranges[1].end))
    }

    /** An empty divergent qri contributes no progression unit in either the row or tikkun canonical domain. */
    @Test
    fun `empty divergent qri has no canonical progression unit in either domain`() {
        val pasuk = Pasuk(
            perekId = 1,
            pasukNum = 1,
            text = "אב",
            segments = listOf(
                PasukSegment(PasukSegment.Type.KTIV, "אב", 1),
                PasukSegment(PasukSegment.Type.QRI, "", -1),
            ),
        )
        val inputs = meshulavInputs()
        val rendered = PasukDisplaySpans.build(pasuk, inputs).joinToString("") { it.text }
        val rowCanonical = PasukDisplaySpans.canonicalSegmentRanges(pasuk, inputs, rendered).map { it.canonicalIndex }
        val tikkunCanonical = TikkunKorimTextBuilder.buildWords(
            listOf(pasuk),
            repeatEachPasuk = false,
            inputs = inputs,
        ) { it.toString() }.asSequence()
            .filter { it.canonicalSegmentIndex != null }
            .flatMap { word ->
                val first = checkNotNull(word.canonicalSegmentIndex)
                (first until first + word.canonicalSegmentCount).asSequence()
            }
            .distinct()
            .toList()

        assertEquals(listOf(1), rowCanonical)
        assertEquals(rowCanonical, tikkunCanonical)
    }

    /** The golden maqaf/qri-ktiv pasuk has one canonical domain across row ranges and tikkun shaped words. */
    @Test
    fun `row and tikkun canonical domains agree on the golden maqaf qri ktiv pasuk`() {
        val database = JdbcSqliteDatabase.Factory.openReadOnly(
            repositoryFile("app/BibleOnSite/Resources/Raw/${BundledContentDatabaseContracts.TANAH_VIEW_FILE_NAME}"),
        )
        val pasuk = database.use { PesukimLoader.load(it, 8) }.first { it.pasukNum == 17 }
        val inputs = meshulavInputs()
        val rendered = PasukDisplaySpans.build(pasuk, inputs).joinToString("") { it.text }
        val rowCanonical = PasukDisplaySpans.canonicalSegmentRanges(pasuk, inputs, rendered).map { it.canonicalIndex }
        val tikkunCanonical = TikkunKorimTextBuilder.buildWords(
            listOf(pasuk),
            repeatEachPasuk = false,
            inputs = inputs,
        ) { it.toString() }.asSequence()
            .filter { it.pasukNum == pasuk.pasukNum && it.canonicalSegmentIndex != null }
            .flatMap { word ->
                val first = checkNotNull(word.canonicalSegmentIndex)
                (first until first + word.canonicalSegmentCount).asSequence()
            }
            .distinct()
            .toList()

        assertEquals(rowCanonical, tikkunCanonical)
        assertTrue(rowCanonical.size > 1)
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
        val spans = PasukDisplaySpans.build(pasuk, meshulavInputs())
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
        val spans = PasukDisplaySpans.build(pasuk, meshulavInputs())
        val text = spans.joinToString("") { it.text }
        assertEquals(nfc("כָּל־הַחַיָּה"), nfc(text))
    }
}

private const val HOTZA_TEXT = "הוצא הַיְצֵא"
private const val HOTZA_KTIV = "הוצא"
private const val HOTZA_QRI = "הַיְצֵ֣א"

private fun nfc(text: String): String = Normalizer.normalize(text, Normalizer.Form.NFC)

private fun loadTable(): TaamimVariantsTable {
    val file = repositoryFile("web/shared/taamim/aseret-hadibrot.json")
    return file.inputStream().use { TaamimVariantsTable.load(it) }
}
