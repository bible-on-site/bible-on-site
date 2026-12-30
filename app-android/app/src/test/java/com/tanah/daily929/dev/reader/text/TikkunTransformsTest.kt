package com.tanah.daily929.dev.reader.text

import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import java.text.Normalizer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Tikkun-flow and marks-stripping contract coverage — hand-built golden segment fixtures. */
class TikkunTransformsTest {

    private fun nfc(text: String): String = Normalizer.normalize(text, Normalizer.Form.NFC)

    /** StripMarks removes vocalization but preserves letters, maqaf and sof pasuq. */
    @Test
    fun `strip marks removes vocalization keeps punctuation`() {
        assertEquals("בראשית", TikkunKorimTextBuilder.stripMarks("בְּרֵאשִׁ֖ית"))
        // Maqaf and sof pasuq survive.
        assertEquals("והיה־אם׃", TikkunKorimTextBuilder.stripMarks("וְהָיָה־אִם׃"))
        assertEquals("", TikkunKorimTextBuilder.stripMarks(null))
        assertEquals("", TikkunKorimTextBuilder.stripMarks(""))
    }

    /** Tikkun words glue maqaf pairs into one unbreakable word. */
    @Test
    fun `tikkun words never break maqaf pairs`() {
        val pasuk = Pasuk(
            perekId = 1,
            pasukNum = 1,
            text = "כָּל־הַחַיָּה",
            segments = listOf(
                PasukSegment(PasukSegment.Type.QRI, "כָּל־", null),
                PasukSegment(PasukSegment.Type.QRI, "הַחַיָּ֨ה", null),
            ),
        )
        val words = TikkunKorimTextBuilder.buildWords(
            listOf(pasuk), repeatEachPasuk = false,
            inputs = TEST_INPUTS,
        ) { num -> num.toString() }
        // Marker word + one glued maqaf word.
        assertEquals(2, words.size)
        assertEquals("1", words[0].text)
        assertEquals(nfc("כָּל־הַחַיָּ֨ה"), nfc(words[1].text))
        assertEquals(1, words[1].canonicalSegmentIndex)
        assertEquals(2, words[1].canonicalSegmentCount)
        assertEquals(0, words[1].copyIndex)
    }

    /** Shnayim mikra doubling in tikkun emits one marker per pasuk pair. */
    @Test
    fun `tikkun shnayim shares one marker per pair`() {
        val pasuk = Pasuk(
            perekId = 1,
            pasukNum = 3,
            text = VAYOMER,
            segments = listOf(PasukSegment(PasukSegment.Type.QRI, VAYOMER, null)),
        )
        val words = TikkunKorimTextBuilder.buildWords(
            listOf(pasuk), repeatEachPasuk = true,
            inputs = TEST_INPUTS,
        ) { num -> num.toString() }
        // One marker, then the pasuk word twice.
        assertEquals(3, words.size)
        assertEquals("3", words[0].text)
        assertTrue(words[0].bold)
        assertEquals(nfc(VAYOMER), nfc(words[1].text))
        assertEquals(nfc(VAYOMER), nfc(words[2].text))
        assertEquals(0, words[1].copyIndex)
        assertEquals(1, words[2].copyIndex)
        assertEquals(words[1].canonicalSegmentIndex, words[2].canonicalSegmentIndex)
    }

    /** Qri note furniture renders beside the canonical qri without becoming a progression unit. */
    @Test
    fun `qri note furniture carries no canonical anchor metadata`() {
        val pasuk = Pasuk(
            perekId = 8,
            pasukNum = 17,
            text = "הוצא הַיְצֵא",
            segments = listOf(
                PasukSegment(PasukSegment.Type.KTIV, "הוצא", 1),
                PasukSegment(PasukSegment.Type.QRI, "הַיְצֵ֣א", -1),
            ),
        )

        val words = TikkunKorimTextBuilder.buildWords(
            listOf(pasuk), repeatEachPasuk = false,
            inputs = TEST_INPUTS,
        ) { num -> num.toString() }

        assertEquals(listOf("17", "הוצא", "(קְרִי:", "הַיְצֵ֣א)"), words.map { nfc(it.text) })
        assertNull(words[2].canonicalSegmentIndex)
        assertEquals(1, words[1].canonicalSegmentIndex)
        assertEquals(2, words[3].canonicalSegmentIndex)
        assertEquals(1, words[3].canonicalSegmentCount)
    }

    /** Even when maqaf glues note furniture onto ktiv, the furniture cannot claim the qri segment. */
    @Test
    fun `maqaf glued qri furniture does not corrupt canonical segment coverage`() {
        val pasuk = Pasuk(
            perekId = 8,
            pasukNum = 17,
            text = "כָּל־הַיְצֵא",
            segments = listOf(
                PasukSegment(PasukSegment.Type.KTIV, "כָּל־", 1),
                PasukSegment(PasukSegment.Type.QRI, "הַיְצֵ֣א", -1),
            ),
        )

        val words = TikkunKorimTextBuilder.buildWords(
            listOf(pasuk), repeatEachPasuk = false,
            inputs = TEST_INPUTS,
        ) { num -> num.toString() }

        assertEquals(nfc("כָּל־(קְרִי:"), nfc(words[1].text))
        assertEquals(1, words[1].canonicalSegmentIndex)
        assertEquals(1, words[1].canonicalSegmentCount)
        assertEquals(2, words[2].canonicalSegmentIndex)
        assertEquals(1, words[2].canonicalSegmentCount)
    }

    /** An empty divergent qri has no spoken progression unit in either row or tikkun canonical domains. */
    @Test
    fun `empty divergent qri furniture stays outside the canonical domain`() {
        val pasuk = Pasuk(
            perekId = 8,
            pasukNum = 17,
            text = "הוצא",
            segments = listOf(
                PasukSegment(PasukSegment.Type.KTIV, "הוצא", 1),
                PasukSegment(PasukSegment.Type.QRI, "", -1),
            ),
        )

        val words = TikkunKorimTextBuilder.buildWords(
            listOf(pasuk), repeatEachPasuk = false,
            inputs = TEST_INPUTS,
        ) { num -> num.toString() }
        val canonicalWords = words.filter { it.canonicalSegmentIndex != null }

        assertEquals(listOf(1), canonicalWords.map { it.canonicalSegmentIndex })
        assertTrue(words.any { it.text.startsWith("(קְרִי:") && it.canonicalSegmentIndex == null })
    }

    /** Ptuha/stuma segments become layout tokens, never literal text. */
    @Test
    fun `tikkun section markers become layout tokens`() {
        val pasuk = Pasuk(
            perekId = 1,
            pasukNum = 5,
            text = "וַיִּקְרָא",
            segments = listOf(
                PasukSegment(PasukSegment.Type.QRI, "וַיִּקְרָא", null),
                PasukSegment(PasukSegment.Type.PTUHA, "", null),
            ),
        )
        val words = TikkunKorimTextBuilder.buildWords(
            listOf(pasuk), repeatEachPasuk = false,
            inputs = TEST_INPUTS,
        ) { num -> num.toString() }
        assertTrue(words.any { it.kind == TikkunWordKind.PTUHA })
        assertTrue(words.none { it.text.contains("{פ}") })
    }
}

private const val VAYOMER = "וַיֹּאמֶר"

private val TEST_INPUTS = PasukDisplayInputs(DivineNameMaskingOptions.DISABLED, null, TaamimMode.MESHULAV)
