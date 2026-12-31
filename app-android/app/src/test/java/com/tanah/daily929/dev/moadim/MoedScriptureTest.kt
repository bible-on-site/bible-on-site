package com.tanah.daily929.dev.moadim

import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.divineNameMaskingOptions
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Pins the inclusive clipping and display order of Moed reading rows. */
class MoedScriptureTest {
    /** Cross-perek boundaries and repeated ranges preserve source order and verse numbers. */
    @Test
    fun buildsSeparateOrderedSectionsAndInclusiveRepeatedRangesAcrossPerakim() {
        val moed = occasion(1).copy(
            sections = listOf(
                MoedSection(2, "הפטרה", 2, listOf(MoedRange(3, 1, 3, 2, 3, 2))),
                MoedSection(
                    1, READING, 1,
                    listOf(MoedRange(2, 2, 1, 1, 1, 1), MoedRange(1, 1, 1, 2, 3, 1)),
                ),
            ),
        )
        val loads = mutableListOf<Int>()
        val sources = mapOf(1 to "בראשית א", 2 to "בראשית ב", 3 to "בראשית ג")
        val rows = moed.readingRows(sources::get) { perek ->
            loads += perek
            (1..3).map { Pasuk(perek, it, "פסוק", emptyList()) }
        }
        assertEquals(
            listOf(READING to "בראשית א ב-בראשית ג א · בראשית א א", "הפטרה" to "בראשית ג ב"),
            rows.filterIsInstance<MoedReadingRow.Section>().map { it.label to it.references },
        )
        assertEquals(listOf(1, 2, 3), loads)
        assertEquals(
            listOf(1 to 2, 1 to 3, 2 to 1, 2 to 2, 2 to 3, 3 to 1, 1 to 1, 3 to 2),
            rows.filterIsInstance<MoedReadingRow.Verse>().map { it.pasuk.perekId to it.pasuk.pasukNum },
        )
    }

    /** Playback receives the complete canonical perek even when display rows clip one range. */
    @Test
    fun readingScriptureRetainsFullCanonicalPerakimForPlayback() {
        val moed = occasion(1).copy(
            sections = listOf(MoedSection(1, READING, 1, listOf(MoedRange(1, 1, 1, 2, 1, 2)))),
        )

        val scripture = moed.readingScripture({ null }) { perek ->
            (1..3).map { Pasuk(perek, it, "פסוק", emptyList()) }
        }

        assertEquals(listOf(2), scripture.rows.filterIsInstance<MoedReadingRow.Verse>().map { it.pasuk.pasukNum })
        assertEquals(listOf(1, 2, 3), scripture.pasukim[1]?.map { it.pasukNum })
    }

    /** Empty and malformed ranges leave headings without attempting invalid database reads. */
    @Test
    fun retainsLabelsWithoutVersesAndDoesNotLoadInvalidRanges() {
        val moed = occasion(1).copy(
            sections = listOf(
                MoedSection(1, "ללא קריאה", 1, null),
                MoedSection(
                    2, "טווח לא תקין", 2,
                    listOf(MoedRange(1, 1, 2, 4, 2, 1), MoedRange(2, 2, 929, 1, 930, 2)),
                ),
            ),
        )
        assertEquals(
            listOf(MoedReadingRow.Section(1, "ללא קריאה", ""), MoedReadingRow.Section(2, "טווח לא תקין", "")),
            moed.readingRows({ null }) { error("invalid range loaded") },
        )
        assertTrue(occasion(1).readingRows({ null }) { error("empty catalogue loaded") }.isEmpty())
    }

    /** Unavailable content does not change the surviving verses' canonical numbers. */
    @Test
    fun omitsUninstalledAndOutOfBoundsVersesWithoutChangingTheirNumbers() {
        val moed = occasion(1).copy(
            sections = listOf(MoedSection(1, READING, 1, listOf(MoedRange(1, 1, 1, 2, 2, 9)))),
        )
        val rows = moed.readingRows({ null }) { perek ->
            if (perek == 1) emptyList() else listOf(Pasuk(2, 3, "פסוק", emptyList()))
        }
        assertEquals(listOf(3), rows.filterIsInstance<MoedReadingRow.Verse>().map { it.pasuk.pasukNum })
    }

    /** The written word stays in the text and the distinct read form is labeled inline. */
    @Test
    fun labelsDivergentQriAfterItsKtiv() {
        val pasuk = Pasuk(
            1, 1, "כתיב קרי המשך",
            listOf(
                PasukSegment(PasukSegment.Type.KTIV, "כתיב", 1),
                PasukSegment(PasukSegment.Type.QRI, "קרי", -1),
                PasukSegment(PasukSegment.Type.QRI, "המשך", null),
            ),
        )
        assertEquals(
            "א  כתיב (קְרִי: קרי) המשך",
            MoedReadingRow.Verse(pasuk).displayText(DivineNameMaskingOptions.DISABLED).text,
        )
    }

    /** Both written and alternate forms follow the configured masking without changing the source pasuk. */
    @Test
    fun rendersDivineNamesUsingTheCurrentPreferences() {
        val preferences = AppPreferences(InMemoryPreferenceStore())
        preferences.putDivineNameMaskOption(AppPreferences.KEY_MASK_YHWH, "dalet")
        val pasuk = Pasuk(
            1, 1, "יהוה אלהים",
            listOf(
                PasukSegment(PasukSegment.Type.KTIV, "יהוה", 1),
                PasukSegment(PasukSegment.Type.QRI, "אלהים", -1),
            ),
        )
        val row = MoedReadingRow.Verse(pasuk)
        assertEquals("א  ד' (קְרִי: א-להים)", row.displayText(preferences.divineNameMaskingOptions()).text)

        preferences.divineNameMaskingEnabled = false
        assertEquals("א  יהוה (קְרִי: אלהים)", row.displayText(preferences.divineNameMaskingOptions()).text)
    }

    private companion object {
        const val READING = "קריאה"
    }
}
