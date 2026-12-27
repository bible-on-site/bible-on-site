package com.tanah.daily929.dev.reader.model

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

internal class PasukAnchorProgressionTest {
    @Test
    fun `top middle and bottom units round trip through the canonical fraction`() {
        val counts = listOf(100)

        for ((unit, fraction) in listOf(0 to 0, 50 to 500, 99 to 990)) {
            assertEquals(fraction, PasukAnchorProgression.measuredFractionMilli(0, unit, counts))
            assertEquals(
                PasukAnchorProgression.Location(0, unit),
                PasukAnchorProgression.locate(fraction, counts),
            )
        }
    }

    @Test
    fun `every unit up to the fraction scale round trips exactly`() {
        val mismatch = (1..PasukAnchorProgression.FRACTION_SCALE).asSequence().flatMap { total ->
            (0 until total).asSequence().map { unit -> Triple(total, unit, listOf(total)) }
        }.firstOrNull { (_, unit, counts) ->
            val fraction = PasukAnchorProgression.measuredFractionMilli(0, unit, counts)
            PasukAnchorProgression.locate(fraction, counts)?.unitIndex != unit
        }

        assertNull("a canonical unit failed its measurement/restoration round trip", mismatch)
    }

    @Test
    fun `repeated rendered copies form one concatenated logical pasuk`() {
        val counts = listOf(40, 60)

        assertEquals(0, PasukAnchorProgression.measuredFractionMilli(0, 0, counts))
        assertEquals(400, PasukAnchorProgression.measuredFractionMilli(1, 0, counts))
        assertEquals(690, PasukAnchorProgression.measuredFractionMilli(1, 29, counts))
        assertEquals(
            PasukAnchorProgression.Location(1, 0),
            PasukAnchorProgression.locate(400, counts),
        )
        assertEquals(
            PasukAnchorProgression.Location(1, 59),
            PasukAnchorProgression.locate(999, counts),
        )
    }

    @Test
    fun `out of range measurements and fractions clamp to real edge units`() {
        val counts = listOf(10, 20)

        assertEquals(0, PasukAnchorProgression.measuredFractionMilli(-2, -1, counts))
        val bottomFraction = PasukAnchorProgression.measuredFractionMilli(99, 999, counts)
        assertEquals(
            PasukAnchorProgression.Location(1, 19),
            PasukAnchorProgression.locate(bottomFraction, counts),
        )
        assertEquals(PasukAnchorProgression.Location(0, 0), PasukAnchorProgression.locate(-1, counts))
        assertEquals(PasukAnchorProgression.Location(1, 19), PasukAnchorProgression.locate(1000, counts))
    }

    @Test
    fun `empty and zero length content has no restorable unit`() {
        assertEquals(0, PasukAnchorProgression.measuredFractionMilli(0, 0, emptyList()))
        assertEquals(0, PasukAnchorProgression.measuredFractionMilli(0, 0, listOf(0, 0)))
        assertNull(PasukAnchorProgression.locate(500, emptyList()))
        assertNull(PasukAnchorProgression.locate(500, listOf(0, 0)))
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
    fun `viewport anchors reject non positive pesukim and fractions outside the scale`() {
        assertThrows(IllegalArgumentException::class.java) { PasukViewportAnchor(0) }
        assertThrows(IllegalArgumentException::class.java) { PasukViewportAnchor(1, -1) }
        assertThrows(IllegalArgumentException::class.java) {
            PasukViewportAnchor(1, PasukAnchorProgression.FRACTION_SCALE)
        }
        assertEquals(999, PasukViewportAnchor(1, 999).intraPasukFractionMilli)
    }
}
