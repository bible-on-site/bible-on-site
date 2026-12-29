package com.tanah.daily929.dev.articles.ui

import com.tanah.daily929.dev.network.ReaderReadingMetric
import com.tanah.daily929.dev.reader.perushim.ReadingTimeFormatter
import com.tanah.daily929.dev.reader.progress.ReadingProgressEngine
import com.tanah.daily929.dev.reader.progress.ReadingProgressUnit

internal fun articleReadingTimeLabel(metric: ReaderReadingMetric?): String? =
    ReadingTimeFormatter.formatReadingTimeLabel(metric?.estimatedSeconds)

internal fun articleReadingProgress(
    units: List<ReadingProgressUnit>,
    totalWords: Int?,
    blockBottoms: List<Int>,
    viewportTop: Int,
    viewportBottom: Int,
): Float {
    if (units.isEmpty() || blockBottoms.isEmpty()) return 0f
    val anchor = viewportTop.coerceAtLeast(0)
    val index = blockBottoms.indexOfFirst { it > anchor }.takeIf { it >= 0 } ?: blockBottoms.lastIndex
    val start = blockBottoms.getOrElse(index - 1) { 0 }
    val within = (anchor - start).toDouble() / (blockBottoms[index] - start).coerceAtLeast(1)
    return ReadingProgressEngine.fraction(units, totalWords, index, within, viewportBottom >= blockBottoms.last())
        .toFloat()
}
