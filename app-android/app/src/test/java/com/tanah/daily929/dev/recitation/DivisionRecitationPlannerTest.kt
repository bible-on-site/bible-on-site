package com.tanah.daily929.dev.recitation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Ordered multi-perek unit decomposition and exact recording clipping. */
class DivisionRecitationPlannerTest {
    /** A canonical cross-perek range contributes its slices in reading order. */
    @Test
    fun `range slices cross perakim in canonical order with clipped outer pesukim`() {
        val slices = DivisionRecitationPlanner.slicesForRange(
            start = DivisionRangeEndpoint(1, 2),
            end = DivisionRangeEndpoint(3, 4),
        )

        assertEquals(
            listOf(
                DivisionPerekSlice(perekId = 1, startPasuk = 2),
                DivisionPerekSlice(perekId = 2),
                DivisionPerekSlice(perekId = 3, endPasuk = 4),
            ),
            slices,
        )
    }

    /** Invalid or reversed coordinates decompose to no playable slice rather than an inverted range. */
    @Test
    fun `invalid range coordinates produce no slices`() {
        assertTrue(
            DivisionRecitationPlanner.slicesForRange(
                DivisionRangeEndpoint(1, 4),
                DivisionRangeEndpoint(1, 2),
            ).isEmpty(),
        )
        assertTrue(
            DivisionRecitationPlanner.slicesForRange(
                DivisionRangeEndpoint(1, 2, 1),
                DivisionRangeEndpoint(1, 2, 0),
            ).isEmpty(),
        )
        assertTrue(
            DivisionRecitationPlanner.slicesForRange(
                DivisionRangeEndpoint(1, 2, -1),
                DivisionRangeEndpoint(1, 2),
            ).isEmpty(),
        )
        assertTrue(
            DivisionRecitationPlanner.slicesForRange(
                DivisionRangeEndpoint(1, 2),
                DivisionRangeEndpoint(1, 3, -1),
            ).isEmpty(),
        )
        assertTrue(
            DivisionRecitationPlanner.slicesForRange(
                DivisionRangeEndpoint(0, 1),
                DivisionRangeEndpoint(1, 2),
            ).isEmpty(),
        )
    }

    /** Ready tracks clip exactly from the first to the last approved word of every slice. */
    @Test
    fun `ready tracks produce exact ordered clips across perakim`() {
        val text = mapOf(
            1 to plannerPasukim(1, listOf(listOf("א", "ב"), listOf("ג"), listOf("ד"))),
            2 to plannerPasukim(2, listOf(listOf("ה"), listOf("ו"))),
        )
        val tracks = text.mapValues { (perek, pasukim) -> plannerTrack(perek, pasukim) }
        val slices = listOf(
            DivisionPerekSlice(perekId = 1, startPasuk = 2),
            DivisionPerekSlice(perekId = 2, endPasuk = 1),
        )

        val segments = planDivisionRecitation(slices, text, tracks)

        assertEquals(listOf(1, 2), segments.map { it.perekId })
        assertEquals(listOf(RecitationRange(300.0, 500.0)), segments[0].ranges)
        assertEquals(listOf(RecitationRange(100.0, 200.0)), segments[1].ranges)
        assertEquals(text[1], segments[0].pasukim)
        assertEquals(text[2], segments[1].pasukim)
    }

    /** A verse-pause preference keeps exact bounds but splits every pasuk into its own clip range. */
    @Test
    fun `verse pauses split ready slices into per-pasuk ranges`() {
        val text = mapOf(1 to plannerPasukim(1, listOf(listOf("א"), listOf("ב"), listOf("ג"))))
        val tracks = text.mapValues { (perek, pasukim) -> plannerTrack(perek, pasukim) }

        val segments = planDivisionRecitation(
            listOf(DivisionPerekSlice(perekId = 1, startPasuk = 2)),
            text,
            tracks,
            versePause = true,
        )

        assertEquals(listOf(RecitationRange(200.0, 300.0), RecitationRange(300.0, 400.0)), segments.single().ranges)
    }

    /** The shared zero-based segment indexes become exact one-based recording-word boundaries. */
    @Test
    fun `intra-pasuk segment edges clip to the approved words of that segment`() {
        val text = mapOf(1 to plannerPasukim(1, listOf(listOf("א", "ב", "ג"))))
        val tracks = text.mapValues { (perek, pasukim) -> plannerTrack(perek, pasukim) }

        val segments = planDivisionRecitation(
            listOf(
                DivisionPerekSlice(
                    perekId = 1,
                    startPasuk = 1,
                    endPasuk = 1,
                    startSegmentIndex = 1,
                    endSegmentIndex = 1,
                ),
            ),
            text,
            tracks,
        )

        assertEquals(listOf(RecitationRange(200.0, 300.0)), segments.single().ranges)
    }

    /** Segment clipping needs approved alignment even when the slice names every pasuk in the perek. */
    @Test
    fun `segment edges on all pesukim still skip unaligned tracks`() {
        val text = mapOf(1 to plannerPasukim(1, listOf(listOf("א", "ב"), listOf("ג", "ד"))))
        val tracks = text.mapValues { (perek, pasukim) -> plannerTrack(perek, pasukim, ready = false) }

        val segments = planDivisionRecitation(
            listOf(
                DivisionPerekSlice(
                    perekId = 1,
                    startPasuk = 1,
                    endPasuk = 2,
                    startSegmentIndex = 1,
                    endSegmentIndex = 0,
                ),
            ),
            text,
            tracks,
        )

        assertTrue(segments.isEmpty())
    }

    /** Unaligned recordings can play only complete perakim; partial slices never leave the unit bounds. */
    @Test
    fun `unaligned tracks play whole perakim but skip partial slices`() {
        val text = mapOf(
            1 to plannerPasukim(1, listOf(listOf("א"), listOf("ב"))),
            2 to plannerPasukim(2, listOf(listOf("ג"), listOf("ד"))),
        )
        val tracks = text.mapValues { (perek, pasukim) -> plannerTrack(perek, pasukim, ready = false) }

        val segments = planDivisionRecitation(
            listOf(
                DivisionPerekSlice(perekId = 1),
                DivisionPerekSlice(perekId = 2, endPasuk = 1),
            ),
            text,
            tracks,
        )

        assertEquals(listOf(1), segments.map { it.perekId })
        assertNull(segments.single().ranges)
    }

    /** Missing audio, missing recordings and changed text are skipped without reordering playable slices. */
    @Test
    fun `unplayable slices are skipped while ordered playable slices remain`() {
        val text = mapOf(
            1 to plannerPasukim(1, listOf(listOf("א"))),
            2 to plannerPasukim(2, listOf(listOf("ב"))),
            3 to plannerPasukim(3, listOf(listOf("ג"))),
        )
        val tracks = text.mapValues { (perek, pasukim) -> plannerTrack(perek, pasukim) }
        val mismatched = tracks + (2 to checkNotNull(tracks[2]).copy(textSha256 = sha256Hex("changed".toByteArray())))

        val segments = planDivisionRecitation(
            listOf(
                DivisionPerekSlice(perekId = 1),
                DivisionPerekSlice(perekId = 2),
                DivisionPerekSlice(perekId = 3),
            ),
            text,
            mismatched,
            installed = setOf(1, 3),
        )

        assertEquals(listOf(1, 3), segments.map { it.perekId })
    }

}
