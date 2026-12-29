package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.recitation.DivisionPerekSlice
import org.junit.Assert.assertEquals
import org.junit.Test

private const val HAFTARA_ASHKENAZI_ID = "haftara-ashkenazi"
private const val HAFTARA_ASHKENAZI_LABEL = "אשכנזים"

/** Canonical playback ordering of Torah and visible Haftarah readings. */
class ParashaRecitationTest {
    /** Torah plays first; a selected custom contributes only its visible variants in published order. */
    @Test
    fun `playback slices follow torah then visible haftarah variants`() {
        val unit = unit(
            haftarot = listOf(
                AuxiliaryReading(
                    id = HAFTARA_ASHKENAZI_ID,
                    label = HAFTARA_ASHKENAZI_LABEL,
                    ranges = listOf(ScriptureRange(6, 1, endPerekId = 7, endPasuk = 2)),
                ),
                AuxiliaryReading(
                    id = "haftara-sefaradi-temani",
                    label = "ספרדים ותימנים",
                    ranges = listOf(ScriptureRange(5, 4, endPerekId = 5, endPasuk = 6)),
                ),
            ),
        )

        assertEquals(
            listOf(
                DivisionPerekSlice(perekId = 1, startPasuk = 2),
                DivisionPerekSlice(perekId = 2, endPasuk = 3),
                DivisionPerekSlice(perekId = 5, startPasuk = 4, endPasuk = 6),
            ),
            ParashaRecitation.playbackSlices(unit, MinhagPreferences.HAFTARA_SEFARADI),
        )
    }

    /** The all-customs view plays every published variant; hidden alternatives are never merged into it. */
    @Test
    fun `all customs keeps alternative haftarah variants separate and ordered`() {
        val unit = unit(
            haftarot = listOf(
                AuxiliaryReading(
                    id = HAFTARA_ASHKENAZI_ID,
                    label = HAFTARA_ASHKENAZI_LABEL,
                    ranges = listOf(ScriptureRange(6, 1, endPerekId = 6, endPasuk = 8)),
                ),
                AuxiliaryReading(
                    id = "haftara-sefaradi",
                    label = "ספרדים",
                    ranges = listOf(ScriptureRange(5, 4, endPerekId = 5, endPasuk = 6)),
                ),
            ),
        )

        val slices = ParashaRecitation.playbackSlices(unit, MinhagPreferences.ALL_CUSTOMS)

        assertEquals(listOf(1, 2, 6, 5), slices.map { it.perekId })
        assertEquals("parasha:12", ParashaRecitation.playbackKey(unit))
    }

    /** When no variant matches the selected custom, playback keeps the same published fallback as display. */
    @Test
    fun `custom without a matching haftarah falls back to every published variant`() {
        val unit = unit(
            haftarot = listOf(
                AuxiliaryReading(
                    id = HAFTARA_ASHKENAZI_ID,
                    label = HAFTARA_ASHKENAZI_LABEL,
                    ranges = listOf(ScriptureRange(6, 1, endPerekId = 6, endPasuk = 8)),
                ),
            ),
        )

        assertEquals(
            listOf(1, 2, 6),
            ParashaRecitation.playbackSlices(unit, MinhagPreferences.HAFTARA_SEFARADI).map { it.perekId },
        )
    }

    private fun unit(haftarot: List<AuxiliaryReading>) = ParashaUnit(
        unitId = 12,
        slug = "test",
        seferId = 1,
        seferName = "בראשית",
        order = 1,
        heading = "בדיקה",
        torahRange = ScriptureRange(1, 2, endPerekId = 2, endPasuk = 3),
        haftarot = haftarot,
        aliyahLayers = emptyList(),
    )
}
