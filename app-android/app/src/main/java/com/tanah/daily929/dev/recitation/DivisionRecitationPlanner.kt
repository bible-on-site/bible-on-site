package com.tanah.daily929.dev.recitation

import com.tanah.daily929.dev.reader.data.Pasuk

/** One inclusive canonical boundary of a division reading range. */
internal data class DivisionRangeEndpoint(
    /** Canonical perek id (1-929). */
    val perekId: Int,
    /** Inclusive 1-based pasuk inside [perekId]. */
    val pasuk: Int,
    /** Optional 0-based segment edge of [pasuk]. */
    val segmentIndex: Int? = null,
)

/** One perek-local part of an ordered division reading range. */
data class DivisionPerekSlice(
    /** Canonical perek id (1-929). */
    val perekId: Int,
    /** Inclusive 1-based first pasuk inside this perek. */
    val startPasuk: Int = 1,
    /** Inclusive 1-based last pasuk inside this perek; [Int.MAX_VALUE] means the perek end. */
    val endPasuk: Int = Int.MAX_VALUE,
    /** Optional 0-based segment edge of [startPasuk]. */
    val startSegmentIndex: Int? = null,
    /** Optional 0-based segment edge of [endPasuk]. */
    val endSegmentIndex: Int? = null,
)

/** One playable perek slice of a division reading unit. */
data class DivisionRecitationSegment(
    /** Canonical perek id. */
    val perekId: Int,
    /** The complete canonical perek text used to validate the recording identity. */
    val pasukim: List<Pasuk>,
    /** Approved source intervals to clip, or null for whole-file playback. */
    val ranges: List<RecitationRange>?,
) {
    /** Converts this segment to the engine's single-perek request shape. */
    fun request(key: String): RecitationRequest = RecitationRequest(key, perekId, pasukim, ranges)
}

/**
 * Shared division-unit recitation planner. It decomposes canonical reading
 * ranges without reordering them, clips ready recordings exactly at approved
 * word boundaries, and skips slices whose recording/text is unavailable so
 * playback can never leave the unit bounds.
 */
internal object DivisionRecitationPlanner {
    /** Decomposes one inclusive canonical range into perek-local slices in canonical order. */
    fun slicesForRange(
        start: DivisionRangeEndpoint,
        end: DivisionRangeEndpoint,
    ): List<DivisionPerekSlice> {
        val validPerekim = start.perekId in 1..929 && end.perekId in 1..929
        val validPasukim = start.pasuk >= 1 && end.pasuk >= 1
        val validSegments = listOfNotNull(start.segmentIndex, end.segmentIndex).all { it >= 0 }
        val validCoordinates = validPerekim && validPasukim && validSegments && coordinatesInOrder(start, end)
        if (!validCoordinates) return emptyList()
        return (start.perekId..end.perekId).map { perekId ->
            DivisionPerekSlice(
                perekId = perekId,
                startPasuk = if (perekId == start.perekId) start.pasuk else 1,
                endPasuk = if (perekId == end.perekId) end.pasuk else Int.MAX_VALUE,
                startSegmentIndex = start.segmentIndex.takeIf { perekId == start.perekId },
                endSegmentIndex = end.segmentIndex.takeIf { perekId == end.perekId },
            )
        }
    }

    private fun coordinatesInOrder(start: DivisionRangeEndpoint, end: DivisionRangeEndpoint): Boolean = when {
        end.perekId != start.perekId -> end.perekId > start.perekId
        end.pasuk != start.pasuk -> end.pasuk > start.pasuk
        start.segmentIndex != null && end.segmentIndex != null -> end.segmentIndex >= start.segmentIndex
        else -> true
    }

    /** Builds the ordered playable segments of [slices]. */
    fun plan(
        slices: List<DivisionPerekSlice>,
        pasukimFor: (Int) -> List<Pasuk>,
        trackFor: (Int) -> RecitationTrack?,
        isInstalled: (Int) -> Boolean,
        versePause: Boolean,
    ): List<DivisionRecitationSegment> {
        val segments = mutableListOf<DivisionRecitationSegment>()
        for (slice in slices) {
            val pasukim = pasukimFor(slice.perekId)
            val track = trackFor(slice.perekId)?.takeIf { it.matches(pasukim) }
            if (pasukim.isNotEmpty() && track != null && isInstalled(slice.perekId)) {
                val wholePerek = isWholePerek(slice, pasukim)
                val ranges = if (track.isReady) exactRanges(slice, track, pasukim, versePause) else null
                val playable = if (track.isReady) ranges != null else wholePerek
                if (playable) {
                    segments += DivisionRecitationSegment(slice.perekId, pasukim, ranges)
                }
            }
        }
        return segments
    }

    private fun isWholePerek(slice: DivisionPerekSlice, pasukim: List<Pasuk>): Boolean {
        val lastPasuk = pasukim.maxOfOrNull { it.pasukNum } ?: return false
        return slice.startPasuk <= 1 && (slice.startSegmentIndex ?: 0) == 0 &&
            slice.endPasuk >= lastPasuk && slice.endSegmentIndex == null
    }

    private fun exactRanges(
        slice: DivisionPerekSlice,
        track: RecitationTrack,
        pasukim: List<Pasuk>,
        versePause: Boolean,
    ): List<RecitationRange>? {
        val words = wordsOf(slice, track, pasukim)
        if (words.isEmpty()) return null
        return if (versePause) {
            words.groupBy { it.pasuk }.toSortedMap().values.mapNotNull(::rangeOf)
        } else {
            listOfNotNull(rangeOf(words))
        }
    }

    private fun wordsOf(
        slice: DivisionPerekSlice,
        track: RecitationTrack,
        pasukim: List<Pasuk>,
    ): List<RecitationWord> {
        val lastPasuk = pasukim.maxOfOrNull { it.pasukNum }
        val endPasuk = minOf(slice.endPasuk, lastPasuk ?: Int.MIN_VALUE)
        if (slice.startPasuk > endPasuk) return emptyList()
        val startSegment = (slice.startSegmentIndex ?: 0) + 1
        val endSegment = slice.endSegmentIndex?.plus(1) ?: Int.MAX_VALUE
        return track.words.filter { word ->
            val afterStart = word.pasuk > slice.startPasuk ||
                (word.pasuk == slice.startPasuk && word.segment >= startSegment)
            val beforeEnd = word.pasuk < endPasuk ||
                (word.pasuk == endPasuk && word.segment <= endSegment)
            afterStart && beforeEnd
        }
    }

    private fun rangeOf(words: List<RecitationWord>): RecitationRange? {
        val start = words.firstOrNull()?.startMs
        val end = words.lastOrNull()?.endMs
        return if (start != null && end != null) RecitationRange(start, end) else null
    }
}
