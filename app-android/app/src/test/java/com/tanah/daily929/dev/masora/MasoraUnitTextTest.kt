package com.tanah.daily929.dev.masora

import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.PasukDisplaySpans
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.reader.text.TaamimVariantsTable
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Pins Masora's inclusive canonical range and rendering coordinates. */
class MasoraUnitTextTest {
    /** Both segment bounds apply when a unit starts and ends in the same pasuk. */
    @Test
    fun clipsBothEndsOfOnePasuk() {
        val unit = unit(MasoraUnitRange(4, 2, 1, 4, 2, 2))
        val pasukim = listOf(pasuk(4, 1, "ראשון"), pasuk(4, 2, "א", "ב", "ג", "ד"), pasuk(4, 3, "אחרון"))

        assertEquals(listOf(MasoraPerekSlice(4, 2, 2, 1, 2)), MasoraUnitText.perekSlicesForUnit(unit))
        val row = MasoraUnitText.buildRows(unit) { pasukim }.single().pasuk
        assertEquals("ב ג", row.text)
        assertEquals(4, row.perekId)
        assertEquals(2, row.pasukNum)
        assertEquals(1, row.segmentIndexOffset)
    }

    /** Interior perakim stay whole; the range endpoints clip only their boundary pesukim. */
    @Test
    fun assemblesMultiplePerakimAndLoadsEachPerekOnce() {
        val unit = unit(MasoraUnitRange(4, 2, 1, 6, 1, 0), MasoraUnitRange(6, 2, null, 6, 2, null))
        val requested = mutableListOf<Int>()
        val rows = MasoraUnitText.buildRows(unit) { perekId ->
            requested += perekId
            listOf(pasuk(perekId, 1, "א", "ב"), pasuk(perekId, 2, "ג", "ד"))
        }

        assertEquals(listOf(4, 5, 6), requested)
        assertEquals(listOf("ד", "א ב", "ג ד", "א", "ג ד"), rows.map { it.pasuk.text })
    }

    /** Playback receives complete unclipped perakim while display rows keep the unit's segment bounds. */
    @Test
    fun buildPayloadRetainsFullCanonicalPerakimForPlayback() {
        val unit = unit(MasoraUnitRange(4, 2, 1, 4, 2, 2))
        val pasukim = listOf(pasuk(4, 1, "ראשון"), pasuk(4, 2, "א", "ב", "ג", "ד"), pasuk(4, 3, "אחרון"))

        val payload = MasoraUnitText.buildPayload(unit) { pasukim }

        assertEquals(listOf("ב ג"), payload.rows.map { it.pasuk.text })
        assertEquals(pasukim, payload.pasukim[4])
    }

    /** The shared join rules keep maqaf pairs and coalesce adjacent parasha breaks. */
    @Test
    fun joinsSegmentsWithCanonicalSpacing() {
        val segments = listOf(
            qri("וַיְהִי־"),
            qri("אוֹר"),
            PasukSegment(PasukSegment.Type.PTUHA, "", null),
            PasukSegment(PasukSegment.Type.STUMA, "", null),
            qri("טוֹב"),
            PasukSegment(PasukSegment.Type.STUMA, "", null),
        )

        assertEquals("וַיְהִי־אוֹר\nטוֹב", MasoraUnitText.buildText(segments))
        assertEquals("", MasoraUnitText.buildText(emptyList()))
    }

    /** Empty/reversed windows do not expose text outside the requested bounds. */
    @Test
    fun returnsNoTextForMissingOrReversedSegments() {
        val source = pasuk(4, 3, "א", "ב")
        assertSame(source, MasoraUnitText.clipPasuk(source, null, null))
        assertTrue(MasoraUnitText.clipPasuk(source, 1, 0).segments.isEmpty())
        assertTrue(MasoraUnitText.clipPasuk(source, 10, null).segments.isEmpty())
        assertTrue(MasoraUnitText.buildRows(unit(MasoraUnitRange(4, 1, null, 4, 2, null))) { emptyList() }.isEmpty())
    }

    /** Read failures are distinct from an empty perek and can be surfaced by the reader. */
    @Test
    fun propagatesPerekReadFailure() {
        val failure = IllegalStateException("test read failure")
        val caught = assertThrows(IllegalStateException::class.java) {
            MasoraUnitText.buildRows(unit(MasoraUnitRange(4, 1, null, 4, 1, null))) { throw failure }
        }
        assertSame(failure, caught)
    }

    /** A clipped word resolves taamim by its canonical coordinate, not by its displayed position. */
    @Test
    fun resolvesTaamimAtOriginalSegmentIndex() {
        val source = pasuk(4, 3, "א", "ב")
        val json = """
            {"passages":[{"perekId":4,"segments":[
              {"coordinate":"3:1","tachton":"ראשון","elyon":"ראשון"},
              {"coordinate":"3:2","tachton":"שני","elyon":"שני"}]}]}
        """.trimIndent()
        val table = json.byteInputStream().use(TaamimVariantsTable::load)
        val inputs = PasukDisplayInputs(DivineNameMaskingOptions.DISABLED, table, TaamimMode.ELYON)
        val clipped = MasoraUnitText.clipPasuk(source, 1, null)
        val rendered = PasukDisplaySpans.build(clipped, inputs).single().text
        assertEquals("שני", rendered)
        assertEquals(mapOf(2 to rendered.indices), PasukDisplaySpans.qriRanges(clipped, inputs, rendered))
    }

    private fun unit(vararg ranges: MasoraUnitRange): MasoraUnit =
        MasoraUnit(1, 1, "בראשית", "בראשית פרשה א", null, ranges.toList())

    private fun pasuk(perek: Int, number: Int, vararg words: String): Pasuk =
        Pasuk(perek, number, words.joinToString(" "), words.map(::qri))

    private fun qri(word: String): PasukSegment = PasukSegment(PasukSegment.Type.QRI, word, null)
}
