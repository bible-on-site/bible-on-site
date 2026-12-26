package com.tanah.daily929.dev.masora

import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.data.PesukimLoader

internal object MasoraUnitText {
    fun perekSlicesForRange(range: MasoraUnitRange): List<MasoraPerekSlice> =
        (range.startPerekId..range.endPerekId).map { perekId ->
            val first = perekId == range.startPerekId
            val last = perekId == range.endPerekId
            MasoraPerekSlice(
                perekId = perekId,
                startPasuk = if (first) range.startPasuk else 1,
                endPasuk = if (last) range.endPasuk else Int.MAX_VALUE,
                startSegmentIndex = range.startSegmentIndex.takeIf { first },
                endSegmentIndex = range.endSegmentIndex.takeIf { last },
            )
        }

    fun perekSlicesForUnit(unit: MasoraUnit): List<MasoraPerekSlice> =
        unit.ranges.flatMap(::perekSlicesForRange)

    fun clipPasuk(source: Pasuk, startSegmentIndex: Int?, endSegmentIndex: Int?): Pasuk {
        if (startSegmentIndex == null && endSegmentIndex == null) return source

        val start = (startSegmentIndex ?: 0).coerceIn(0, source.segments.size)
        val end = (endSegmentIndex ?: source.segments.lastIndex).coerceAtMost(source.segments.lastIndex)
        val segments = if (start <= end) source.segments.subList(start, end + 1) else emptyList()
        return Pasuk(source.perekId, source.pasukNum, buildText(segments), segments, source.segmentIndexOffset + start)
    }

    fun buildText(segments: List<PasukSegment>): String = buildString {
        segments.forEach { PesukimLoader.appendSegmentText(this, it.type, it.value) }
    }.trimEnd()

    fun buildRows(unit: MasoraUnit, loadPasukim: (Int) -> List<Pasuk>): List<MasoraPasukRow> {
        val cache = mutableMapOf<Int, List<Pasuk>>()
        return perekSlicesForUnit(unit).flatMap { slice ->
            val pasukim = cache.getOrPut(slice.perekId) { loadPasukim(slice.perekId) }
            pasukim.filter { it.pasukNum in slice.startPasuk..slice.endPasuk }.map { pasuk ->
                MasoraPasukRow(
                    clipPasuk(
                        pasuk,
                        slice.startSegmentIndex.takeIf { pasuk.pasukNum == slice.startPasuk },
                        slice.endSegmentIndex.takeIf { pasuk.pasukNum == slice.endPasuk },
                    ),
                )
            }
        }
    }
}
