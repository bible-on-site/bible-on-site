package com.tanah.daily929.dev.reader.perushim

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Commentary progress-axis validation and interpolation contract. */
class PerushProgressUnitsTest {

    /** Valid units flatten in pasuk order and then catalog/display order inside each pasuk. */
    @Test
    fun `valid units flatten in visual reading order`() {
        val projection = PerushProgressUnits.forInlineScroller(
            pasukNums = listOf(1, 2),
            selectedPerushim = listOf(
                perush(20, 20),
                perush(100, 10),
            ),
            noteUnitsByPerush = mapOf(
                20 to listOf(unit("2:0", 20, 20)),
                100 to listOf(unit("1:0", 4, 4), unit("1:1", 6, 10)),
            ),
        )
        assertTrue(projection.visible)
        assertEquals(30, projection.totalWords)
        assertEquals(listOf(100 to 1, 20 to 2), projection.blocks.map { it.perushId to it.pasukNum })
        assertEquals(listOf(10, 30), projection.blocks.map { it.cumulativeWords })
    }

    /** Multiple notes of one perush and pasuk aggregate into one measured block. */
    @Test
    fun `same pasuk perush notes aggregate into one block`() {
        val projection = PerushProgressUnits.forInlineScroller(
            pasukNums = listOf(1),
            selectedPerushim = listOf(perush(100, 7)),
            noteUnitsByPerush = mapOf(100 to listOf(unit("1:0", 3, 3), unit("1:1", 4, 7))),
        )
        assertEquals(1, projection.blocks.size)
        assertEquals(7, projection.blocks.single().wordCount)
    }

    /** Missing metrics, malformed keys, bad ordering or totals, and incomplete totals hide the whole axis. */
    @Test
    fun `corrupt unknown or incomplete metrics collapse the whole projection`() {
        val selected = listOf(perush(100, 10), perush(20, 5))
        val valid100 = listOf(unit("1:0", 10, 10))
        val cases = listOf(
            emptyMap(),
            mapOf(100 to valid100),
            mapOf(100 to valid100, 20 to listOf(unit("bad", 5, 5))),
            mapOf(100 to valid100, 20 to listOf(unit("1:1", 2, 2), unit("1:0", 3, 5))),
            mapOf(100 to valid100, 20 to listOf(unit("1:0", 5, 4))),
            mapOf(100 to valid100, 20 to listOf(unit("1:0", 4, 4))),
            mapOf(100 to valid100, 20 to listOf(unit("99:0", 5, 5))),
            mapOf(100 to valid100, 20 to listOf(unit("1:0", -1, -1))),
        )
        for (units in cases) {
            assertFalse(
                "case must hide instead of presenting partial progress",
                PerushProgressUnits.forInlineScroller(listOf(1), selected, units).visible,
            )
        }
    }

    /** A null word count means unknown and hides the axis; zero is a verified-empty valid total. */
    @Test
    fun `unknown words hide while verified empty remains valid but invisible`() {
        val pasukim = listOf(1)
        val unknown = PerushProgressUnits.forInlineScroller(
            pasukim,
            listOf(Perush(100, "רש\"י", 1, ReadingMetric(null, null, 180, 1, "hash"))),
            mapOf(100 to emptyList()),
        )
        assertFalse(unknown.visible)
        val empty = PerushProgressUnits.forInlineScroller(
            pasukim,
            listOf(perush(100, 0)),
            mapOf(100 to emptyList()),
        )
        assertFalse(empty.visible)
        assertEquals(0, empty.totalWords)
    }

    /** Earlier pasukim count fully, same-row blocks interpolate by measured share, and later rows count zero. */
    @Test
    fun `fraction interpolates only measured blocks inside the anchor pasuk`() {
        val projection = PerushProgressUnits.forInlineScroller(
            pasukNums = listOf(1, 2, 3),
            selectedPerushim = listOf(perush(100, 60)),
            noteUnitsByPerush = mapOf(
                100 to listOf(unit("1:0", 10, 10), unit("2:0", 20, 30), unit("3:0", 30, 60)),
            ),
        )
        val fraction = PerushProgressUnits.fraction(
            projection,
            anchorPasukNum = 2,
            anchorBlockFractions = mapOf(100 to 0.25),
            contentEndVisible = false,
        )
        assertEquals(15.0 / 60.0, fraction, 0.0001)
    }

    /** Unmeasured blocks never fabricate interpolation and content end always completes the axis. */
    @Test
    fun `unmeasured blocks stay at row boundary and content end completes`() {
        val projection = PerushProgressUnits.forInlineScroller(
            pasukNums = listOf(1, 2),
            selectedPerushim = listOf(perush(100, 30)),
            noteUnitsByPerush = mapOf(100 to listOf(unit("1:0", 10, 10), unit("2:0", 20, 30))),
        )
        assertEquals(
            10.0 / 30.0,
            PerushProgressUnits.fraction(projection, 2, emptyMap(), contentEndVisible = false),
            0.0001,
        )
        assertEquals(1.0, PerushProgressUnits.fraction(projection, 1, null, contentEndVisible = true), 0.0001)
    }

    private fun perush(id: Int, words: Int): Perush = Perush(
        id,
        "perush$id",
        id,
        ReadingMetric(words, words, 180, 1, "hash"),
    )

    private fun unit(key: String, words: Int, cumulative: Int): ReadingProgressUnit =
        ReadingProgressUnit(key, words, cumulative)
}
