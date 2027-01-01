package com.tanah.daily929.dev.reader.text

import androidx.compose.ui.text.buildAnnotatedString
import com.tanah.daily929.dev.content.repositoryFile
import com.tanah.daily929.dev.reader.data.NiqqudEdition
import com.tanah.daily929.dev.reader.data.NiqqudFeature
import com.tanah.daily929.dev.reader.data.NiqqudReading
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.data.PesukimLoader
import com.tanah.daily929.dev.reader.ui.appendScriptureSpans
import com.tanah.daily929.dev.recitation.RecitationFixtures
import com.tanah.daily929.dev.recitation.RecitationWord
import com.tanah.daily929.dev.recitation.sha256Hex
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val RAW = "וְאָמַרְתָּ֣"
private const val READ = "וְאָֽמַרְתָּ֣"
private const val TEST_TOKEN = "e3c11@Bָֽ"
private val inputs = PasukDisplayInputs(DivineNameMaskingOptions.DISABLED, null, TaamimMode.MESHULAV)

/** Covers the shipped reading, audio identity and per-letter shaping in verse and tikkun layouts. */
class NiqqudReadingTest {
    /** The reading changes UTF-16 offsets, while playback continues to use the original word and segment. */
    @Test
    fun beharPreservesRecordingIdentity() {
        val edition = NiqqudEdition.load { repositoryFile("web/shared/niqqud/reading.json").inputStream() }
        val words = listOf("דַּבֵּ֞ר", "אֶל־", "בְּנֵ֤י", "יִשְׂרָאֵל֙", RAW, "אֲלֵהֶ֔ם", "כִּ֤י", "תָבֹ֙אוּ֙")
        val rows = words.map { PesukimLoader.SegmentRow(2, PasukSegment.Type.QRI, it, null) }
        val pasuk = PesukimLoader.buildPasukim(rows, 115, edition).single()
        val spans = PasukDisplaySpans.build(pasuk, inputs, recitingSegment = 5, selected = true)
        val text = spans.joinToString("") { it.text }
        val ranges = PasukDisplaySpans.qriRanges(pasuk, inputs, text)
        assertEquals(READ, text.substring(ranges.getValue(5)))
        assertEquals("תָבֹ֨אוּ֙", text.substring(ranges.getValue(8)))
        val reciting = spans.single { it.color == PasukSpanColor.RECITING }
        assertTrue(reciting.bold)
        assertEquals(listOf(NiqqudFeature(0, 2, "'ss04'")), reciting.features)
        var plainOffset = 0
        val expectedPlainFeatures = pasuk.segments.take(4).flatMap { segment ->
            val shifted = segment.featuresFor(segment.value).map { it.shifted(plainOffset) }
            plainOffset += segment.value.length + if (segment.value.endsWith(DivineNameForms.MAQAF)) 0 else 1
            shifted
        }
        assertEquals(expectedPlainFeatures, spans.first().features)
        assertTrue(NiqqudFeature(3, 7, "'ss05'") in spans.first().features)
        assertEquals(listOf("'ss06'", "'ss06'"), spans.last().features.map { it.settings })
        val stream = words.mapIndexed { i, word -> "2:${i + 1}:$word" }.joinToString("\n")
        val track = RecitationFixtures.track().copy(
            perekId = 115,
            textSha256 = sha256Hex(stream.toByteArray()),
            words = words.mapIndexed { i, word -> RecitationWord(2, i + 1, word) },
        )
        assertTrue(track.matches(listOf(pasuk)))
        assertTrue(pasuk.text.contains(RAW))
    }

    /** Missing assets and unknown versions degrade to the same unmodified reading. */
    @Test
    fun fallsBackToRawWhenUnavailable() {
        val missing = NiqqudEdition.load { throw IOException() }
        val corrupt = NiqqudEdition.load { "{".byteInputStream() }
        val newer = NiqqudEdition.load { """{"version":2,"chapters":[["$TEST_TOKEN"]]}""".byteInputStream() }
        for (edition in listOf(missing, corrupt, newer)) assertTrue(edition.tokens(1, 1).isEmpty())
    }

    /** A stale checksum, an unpaired qadma or an attempt to edit consonants fails closed. */
    @Test
    fun malformedTokensLeaveScriptureUnchanged() {
        val bad = listOf(null, "", "00001", "e3c18", "e3c14", "e3c1@Aא", "e3c1@Zֽ", "e3c1@AB־", "e3c1@AA")
        for (token in bad) assertNull(NiqqudReading.decode(RAW, token))
        assertNull(NiqqudReading.decode("$RAW־", TEST_TOKEN))
        val qadma = "אַתָּ֨ה"
        assertNull(NiqqudReading.decode(qadma, checksum(qadma) + "04"))
        assertNull(PasukSegment(PasukSegment.Type.KTIV, RAW, 1, TEST_TOKEN).reading)
    }

    /** A clipped qri retains its raw index through brackets, alternate readings and masking. */
    @Test
    fun qriAndAlternateDisplayPreserveOffsets() {
        val segment = PasukSegment(PasukSegment.Type.QRI, RAW, -1, TEST_TOKEN)
        val pasuk = Pasuk(115, 2, RAW, listOf(segment), segmentIndexOffset = 4)
        val spans = PasukDisplaySpans.build(pasuk, inputs)
        val text = buildAnnotatedString { appendScriptureSpans(spans) { null } }
        val range = PasukDisplaySpans.qriRanges(pasuk, inputs, text.text).getValue(5)
        assertEquals(READ, text.text.substring(range))
        assertEquals(range.first, text.spanStyles.single().start)
        assertTrue(segment.featuresFor("ה'").isEmpty())
        val mapping = repositoryFile("web/shared/taamim/aseret-hadibrot.json")
        val taamim = mapping.inputStream().use { TaamimVariantsTable.load(it) }
        val tachton = PasukDisplayInputs(inputs.masking, taamim, TaamimMode.TACHTON)
        val variant = PasukDisplaySpans.build(Pasuk(70, 2, RAW, listOf(segment)), tachton)
        assertTrue(variant.all { it.features.isEmpty() })
    }

    /** A tikkun word spans both sides of maqaf and keeps a paseq outside the final letter cluster. */
    @Test
    fun maqafMergesClusterOffsets() {
        val first = "כְּל־"
        val second = "דָּבָר ׀"
        val segments = listOf(
            PasukSegment(PasukSegment.Type.QRI, first, null, checksum(first) + "3"),
            PasukSegment(PasukSegment.Type.QRI, second, null, checksum(second) + "2@B"),
        )
        val pasuk = Pasuk(1, 1, first + second, segments)
        val words = TikkunKorimTextBuilder.buildWords(listOf(pasuk), false, inputs) { "א" }
        assertEquals("כְּל־דָּבר", words[1].text)
        assertEquals("כל־דבר", TikkunKorimTextBuilder.stripMarks(words[1].text))
        assertEquals(listOf(0, first.length), words[1].features.map { it.start })
        assertEquals("'ss04', 'ss05'", words[1].features.first().settings)
        assertEquals(2, words[1].canonicalSegmentCount)
        assertEquals("׀", words.last().text)
        assertEquals("מ ׀", TikkunKorimTextBuilder.stripMarks("מָ\u034Fֽ ׀"))
        assertTrue(words.last().features.isEmpty())
    }

    private fun checksum(text: String) = (text.hashCode() and 0xffff).toString(16).padStart(4, '0')
}
