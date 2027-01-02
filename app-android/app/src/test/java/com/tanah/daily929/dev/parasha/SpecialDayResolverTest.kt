package com.tanah.daily929.dev.parasha

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

private const val MAFTIR_LABEL = "מפטיר"
private const val ROSH_CHODESH_ID = "rosh-chodesh"

/** Pure special-day scroll-opening, merging, division-selection, and title-offset behavior. */
class SpecialDayResolverTest {
    /** A maftir-only division is read from the nearest opening of the fullest Rosh Chodesh division. */
    @Test
    fun assignsEachDivisionToTheNearestOpeningOfTheFullestDivision() {
        val shekalimMaftir = sourceAliyah(1, MAFTIR_LABEL, rawScroll = 1, range = range(80, 11, 80, 16))
        val roshChodeshSheviit = sourceAliyah(1, "שביעי", rawScroll = 1, range = range(145, 9, 145, 15))
        val roshChodeshMaftir = sourceAliyah(2, MAFTIR_LABEL, rawScroll = 2, range = range(80, 11, 80, 16))
        val reading = resolve(
            sourceDivision("shabbat", listOf(shekalimMaftir)),
            sourceDivision(ROSH_CHODESH_ID, listOf(roshChodeshSheviit, roshChodeshMaftir)),
        )

        assertEquals(2, reading.scrolls.size)
        assertEquals(listOf(range(145, 9, 145, 15)), reading.scrolls[0])
        assertEquals(listOf(range(80, 11, 80, 16)), reading.scrolls[1])
        assertEquals(1, reading.divisions.first { it.id == "shabbat" }.aliyot.single().scroll)
        assertEquals(0, reading.divisions.first { it.id == ROSH_CHODESH_ID }.aliyot[0].scroll)
        assertEquals(1, reading.divisions.first { it.id == ROSH_CHODESH_ID }.aliyot[1].scroll)
    }

    /** One scroll's disjoint aliyah ranges merge when they overlap or touch across a perek boundary. */
    @Test
    fun mergesOverlappingAndAdjacentRangesInsideEachScrollOnly() {
        val firstPart = sourceAliyah(1, "ראשון", rawScroll = 1, range = range(186, 1, 186, 20))
        val secondPart = sourceAliyah(2, "שני", rawScroll = 1, range = range(186, 21, 187, 12))
        val duplicatePart = sourceAliyah(3, "שלישי", rawScroll = 1, range = range(186, 10, 187, 2))
        val bereshit = sourceAliyah(4, "חתן תורה", rawScroll = 2, range = range(1, 1, 2, 3))
        val offering = sourceAliyah(5, MAFTIR_LABEL, rawScroll = 3, range = range(146, 35, 146, 39))
        val reading = resolve(
            sourceDivision("weekday", listOf(firstPart, secondPart, duplicatePart, bereshit, offering)),
            pasukCounts = mapOf(186 to 20),
        )

        assertEquals(3, reading.scrolls.size)
        assertEquals(listOf(range(186, 1, 187, 12)), reading.scrolls[0])
        assertEquals(listOf(range(1, 1, 2, 3)), reading.scrolls[1])
        assertEquals(listOf(range(146, 35, 146, 39)), reading.scrolls[2])
    }

    /** Exact perek-edge adjacency merges; a gap before the next perek remains two ranges. */
    @Test
    fun mergesOnlyExactCanonicalPasukAdjacencyAcrossPerakim() {
        val counts = mapOf(1 to 3, 2 to 3)
        val merged = SpecialDayResolver.mergeRanges(
            listOf(range(1, 2, 1, 3), range(2, 1, 2, 2)),
            counts::get,
        )
        val separated = SpecialDayResolver.mergeRanges(
            listOf(range(1, 2, 1, 2), range(2, 1, 2, 2)),
            counts::get,
        )

        assertEquals(listOf(range(1, 2, 2, 2)), merged)
        assertEquals(listOf(range(1, 2, 1, 2), range(2, 1, 2, 2)), separated)
    }

    /** Explicit division choice wins, then the reader's custom, then the curated first division. */
    @Test
    fun selectsDivisionsInWebsiteOrder() {
        val edot = division("edot-hamizrah", customs = listOf("עדות המזרח"))
        val ashkenaz = division("ashkenaz", customs = listOf("אשכנז", "חב\"ד"))
        val alternative = division("alt-hebcal")
        val divisions = listOf(edot, ashkenaz, alternative)

        assertEquals(alternative, selectTiqqunDivision(divisions, "alt-hebcal", "אשכנז"))
        assertEquals(ashkenaz, selectTiqqunDivision(divisions, null, "חב\"ד"))
        assertEquals(edot, selectTiqqunDivision(divisions, null, "all"))
        assertEquals(edot, selectTiqqunDivision(divisions, "missing", "all"))
    }

    /** Display ordinals follow each scroll's place in the division, shifted for the weekly scroll. */
    @Test
    fun titlesScrollsByDivisionUseOrderAndWeeklyOffset() {
        assertEquals("ספר שני", specialDayScrollTitle(1, listOf(1), titleOffset = 1))
        assertEquals("ספר שני", specialDayScrollTitle(0, listOf(0, 1), titleOffset = 1))
        assertEquals("ספר שלישי", specialDayScrollTitle(1, listOf(0, 1), titleOffset = 1))
        assertEquals("ספר ראשון", specialDayScrollTitle(0, listOf(0, 1, 2), titleOffset = 0))
        assertEquals("ספר שלישי", specialDayScrollTitle(2, listOf(0, 1, 2), titleOffset = 0))
        assertNull(specialDayScrollTitle(0, listOf(0), titleOffset = null))
        assertNull(specialDayScrollTitle(2, listOf(0, 1), titleOffset = 0))
    }

    private fun resolve(
        vararg divisions: SpecialDayDivisionSource,
        pasukCounts: Map<Int, Int> = emptyMap(),
    ): SpecialDayReading {
        val occasion = SpecialDayOccasion(
            slug = "test",
            name = "test",
            group = "test",
            withWeeklyParasha = false,
            notes = emptyList(),
            haftarot = emptyList(),
        )
        return SpecialDayResolver.resolve(occasion, divisions.toList(), pasukCounts::get)
    }

    private fun sourceDivision(
        id: String,
        aliyot: List<SpecialDayAliyahSource>,
    ) = SpecialDayDivisionSource(id, id, emptyList(), "test", aliyot)

    private fun sourceAliyah(
        ordinal: Int,
        label: String,
        rawScroll: Int,
        range: ScriptureRange,
    ) = SpecialDayAliyahSource(ordinal, "aliyah", label, rawScroll, range)

    private fun division(
        id: String,
        customs: List<String> = emptyList(),
        scrolls: List<Int> = listOf(0),
    ) = TiqqunDivision(
        id = id,
        label = id,
        customs = customs,
        source = "test",
        aliyot = scrolls.mapIndexed { index, scroll ->
            TiqqunAliyah(index + 1, "aliyah", "test", range(1, 1, 1, 1), scroll)
        },
    )

    private fun range(startPerek: Int, startPasuk: Int, endPerek: Int, endPasuk: Int) = ScriptureRange(
        startPerekId = startPerek,
        startPasuk = startPasuk,
        endPerekId = endPerek,
        endPasuk = endPasuk,
    )
}
