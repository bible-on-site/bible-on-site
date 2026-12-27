package com.tanah.daily929.dev.reader.model

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

internal class PasukAnchorProgressionTest {
    @Test
    fun `top middle and bottom units round trip through the canonical fraction`() {
        for ((unit, fraction) in listOf(0 to 0, 50 to 500, 99 to 990)) {
            assertEquals(fraction, PasukAnchorProgression.measuredFractionMilli(unit, 100))
            assertEquals(unit, PasukAnchorProgression.locate(fraction, 100))
        }
    }

    @Test
    fun `every unit up to the fraction scale round trips exactly`() {
        val mismatch = (1..PasukAnchorProgression.FRACTION_SCALE).asSequence().flatMap { total ->
            (0 until total).asSequence().map { unit -> total to unit }
        }.firstOrNull { (total, unit) ->
            val fraction = PasukAnchorProgression.measuredFractionMilli(unit, total)
            PasukAnchorProgression.locate(fraction, total) != unit
        }

        assertNull("a canonical unit failed its measurement/restoration round trip", mismatch)
    }

    @Test
    fun `fractions are scoped to one rendered copy while copy identity stays explicit`() {
        val firstCopy = PasukViewportAnchor(7, PasukAnchorProgression.measuredFractionMilli(3, 10), copyIndex = 0)
        val secondCopy = PasukViewportAnchor(7, PasukAnchorProgression.measuredFractionMilli(3, 10), copyIndex = 1)

        assertEquals(firstCopy.intraPasukFractionMilli, secondCopy.intraPasukFractionMilli)
        assertEquals(0, firstCopy.copyIndex)
        assertEquals(1, secondCopy.copyIndex)
    }

    @Test
    fun `out of range measurements and fractions clamp to real edge units`() {
        assertEquals(0, PasukAnchorProgression.measuredFractionMilli(-1, 10))
        val bottomFraction = PasukAnchorProgression.measuredFractionMilli(999, 10)
        assertEquals(9, PasukAnchorProgression.locate(bottomFraction, 10))
        assertEquals(0, PasukAnchorProgression.locate(-1, 10))
        assertEquals(9, PasukAnchorProgression.locate(1000, 10))
    }

    @Test
    fun `empty content has no restorable unit`() {
        assertEquals(0, PasukAnchorProgression.measuredFractionMilli(0, 0))
        assertNull(PasukAnchorProgression.locate(500, 0))
    }

    @Test
    fun `scroll targets clamp at the reading start and changed viewport end`() {
        assertEquals(
            1072,
            PasukAnchorProgression.clampedScrollTarget(
                contentTopPx = 1000,
                targetOffsetPx = 120,
                topInsetPx = 48,
                maxScrollPx = 2000,
            ),
        )
        assertEquals(
            0,
            PasukAnchorProgression.clampedScrollTarget(
                contentTopPx = 20,
                targetOffsetPx = 0,
                topInsetPx = 48,
                maxScrollPx = 2000,
            ),
        )
        assertEquals(
            500,
            PasukAnchorProgression.clampedScrollTarget(
                contentTopPx = 1000,
                targetOffsetPx = 120,
                topInsetPx = 48,
                maxScrollPx = 500,
            ),
        )
    }

    @Test
    fun `viewport anchors reject invalid pesukim fractions and copies`() {
        assertThrows(IllegalArgumentException::class.java) { PasukViewportAnchor(0) }
        assertThrows(IllegalArgumentException::class.java) { PasukViewportAnchor(1, -1) }
        assertThrows(IllegalArgumentException::class.java) {
            PasukViewportAnchor(1, PasukAnchorProgression.FRACTION_SCALE)
        }
        assertThrows(IllegalArgumentException::class.java) { PasukViewportAnchor(1, 10, copyIndex = -1) }
        assertThrows(IllegalArgumentException::class.java) { PasukViewportAnchor(1, null, copyIndex = 1) }
        assertEquals(999, PasukViewportAnchor(1, 999).intraPasukFractionMilli)
    }
}
