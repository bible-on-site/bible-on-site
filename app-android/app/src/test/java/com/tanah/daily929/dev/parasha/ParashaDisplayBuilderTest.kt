package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.catalog.CatalogPerek
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val SEFER_BERESHIT = "בראשית"
private const val SEFER_YESHAYAHU = "ישעיהו"
private const val SEFER_YIRMIYAHU = "ירמיהו"
private const val SCHEME_SHABBAT = "shabbat"
private const val LABEL_SHABBAT = "שבת"
private const val ROLE_ALIYAH = "aliyah"

/**
 * Unit tests for [ParashaDisplayBuilder]: canonical Hebrew range formatting,
 * aliyah marker folding/merging, joined reading tags, and Haftarah filtering.
 */
class ParashaDisplayBuilderTest {

    private val catalog = PerekCatalog(
        mapOf(
            1 to CatalogPerek(1, 1, SEFER_BERESHIT, 1, null, "", 31),
            6 to CatalogPerek(6, 1, SEFER_BERESHIT, 6, null, "", 22),
            400 to CatalogPerek(400, 12, SEFER_YESHAYAHU, 42, null, "", 25),
            450 to CatalogPerek(450, 13, SEFER_YIRMIYAHU, 2, null, "", 37),
        ),
    )

    /** Range labels follow the canonical Hebrew format for single pasuk, same perek, same sefer, and sefer jump. */
    @Test
    fun `range label formats single pasuk, same perek, same sefer, and cross sefer`() {
        assertEquals(
            "בראשית א א",
            ParashaDisplayBuilder.rangeLabel(ScriptureRange(1, 1, null, 1, 1, null), catalog),
        )
        assertEquals(
            "בראשית א א-ח",
            ParashaDisplayBuilder.rangeLabel(ScriptureRange(1, 1, null, 1, 8, null), catalog),
        )
        assertEquals(
            "בראשית א א - ו ח",
            ParashaDisplayBuilder.rangeLabel(ScriptureRange(1, 1, null, 6, 8, null), catalog),
        )
        assertEquals(
            "ישעיהו מב ה - ירמיהו ב ג",
            ParashaDisplayBuilder.rangeLabel(ScriptureRange(400, 5, null, 450, 3, null), catalog),
        )
    }

    /** Display rows emit Torah with merged aliyah markers followed by filtered Haftarah sections. */
    @Test
    fun `buildRows merges agreeing aliyah markers and filters haftara custom`() {
        val unit = sampleUnitWithChabadSubstitute()
        val loader: (Int) -> List<Pasuk> = { perekId ->
            (1..5).map { num ->
                Pasuk(perekId, num, "פסוק $num", listOf(PasukSegment(PasukSegment.Type.QRI, "פסוק", null)))
            }
        }

        val allRows = ParashaDisplayBuilder.buildRows(
            unit = unit,
            catalog = catalog,
            aliyahCustom = MinhagPreferences.ALL_CUSTOMS,
            haftaraCustom = MinhagPreferences.HAFTARA_SEFARADI,
            loadPasukim = loader,
        )

        val sectionTitles = allRows.filterIsInstance<ParashaDisplayRow.SectionHeader>().map { it.title }
        assertEquals(listOf("תורה", "הפטרה - ספרדים"), sectionTitles)

        val markers = allRows.filterIsInstance<ParashaDisplayRow.AliyahMarker>().map { it.text }
        assertEquals(listOf("ראשון · שבת", "שני · שבת", "שני · מנהג חב\"ד · שבת"), markers)

        val chabadOnlyRows = ParashaDisplayBuilder.buildRows(
            unit = unit,
            catalog = catalog,
            aliyahCustom = MinhagPreferences.ALIYAH_CHABAD,
            haftaraCustom = MinhagPreferences.ALL_CUSTOMS,
            loadPasukim = loader,
        )
        val chabadMarkers = chabadOnlyRows.filterIsInstance<ParashaDisplayRow.AliyahMarker>().map { it.text }
        assertEquals(listOf("ראשון · מנהג חב\"ד · שבת", "שני · מנהג חב\"ד · שבת"), chabadMarkers)
        assertTrue(chabadOnlyRows.filterIsInstance<ParashaDisplayRow.SectionHeader>().size == 3)
    }

    private fun sampleUnitWithChabadSubstitute(): ParashaUnit {
        val baseLayer = AliyahLayer(
            readingId = "r1",
            readingKind = "standalone",
            readingLabel = "פרשת בראשית",
            applicability = null,
            schemeId = SCHEME_SHABBAT,
            schemeLabel = LABEL_SHABBAT,
            customId = null,
            customLabel = null,
            fallbackCustomIds = listOf(MinhagPreferences.ALIYAH_ASHKENAZ),
            boundaries = listOf(
                AliyahBoundary(1, ROLE_ALIYAH, "ראשון", 1, 1),
                AliyahBoundary(2, ROLE_ALIYAH, "שני", 1, 2),
            ),
        )
        val chabadLayer = baseLayer.copy(
            customId = MinhagPreferences.ALIYAH_CHABAD,
            customLabel = MinhagPreferences.ALIYAH_CHABAD,
            fallbackCustomIds = null,
            boundaries = listOf(
                AliyahBoundary(1, ROLE_ALIYAH, "ראשון", 1, 1),
                AliyahBoundary(2, ROLE_ALIYAH, "שני", 1, 3),
            ),
        )
        return ParashaUnit(
            unitId = 1,
            slug = SEFER_BERESHIT,
            seferId = 1,
            seferName = SEFER_BERESHIT,
            order = 1,
            heading = SEFER_BERESHIT,
            torahRange = ScriptureRange(1, 1, null, 1, 3, null),
            haftarot = listOf(
                AuxiliaryReading("haftara-ashkenazi", "אשכנזים", listOf(ScriptureRange(400, 5, null, 400, 5, null))),
                AuxiliaryReading("haftara-sefaradi", "ספרדים", listOf(ScriptureRange(450, 1, null, 450, 1, null))),
            ),
            aliyahLayers = listOf(baseLayer, chabadLayer),
        )
    }

    /** Joined reading layers include their reading label and applicability in the marker tag. */
    @Test
    fun `joined aliyah layer formats applicability in tag`() {
        val joined = AliyahLayer(
            readingId = "joined:22-23",
            readingKind = "joined",
            readingLabel = "ויקהל-פקודי",
            applicability = "שנה פשוטה",
            schemeId = SCHEME_SHABBAT,
            schemeLabel = LABEL_SHABBAT,
            customId = null,
            customLabel = null,
            fallbackCustomIds = null,
            boundaries = emptyList(),
        )
        assertEquals("ויקהל-פקודי (שנה פשוטה) · שבת", ParashaDisplayBuilder.aliyahLayerTag(joined))
    }
}
