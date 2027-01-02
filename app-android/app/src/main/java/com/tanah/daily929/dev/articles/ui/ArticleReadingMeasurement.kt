package com.tanah.daily929.dev.articles.ui

import com.tanah.daily929.dev.reader.progress.ReadingProgressUnit

/** Resolves every progress block boundary across independently laid-out body text fragments. */
internal fun articleProgressEnds(
    units: List<ReadingProgressUnit>,
    blockEnds: List<Int>,
    textSegments: List<ArticleTextSegment>,
): List<Int>? {
    val ends = mutableListOf<Int>()
    for (index in units.indices) {
        val block = units[index].key.toIntOrNull() ?: index
        val offset = blockEnds.getOrElse(block) { blockEnds.last() }
        val bottom = lineBottomAtBodyOffset(textSegments, offset)
        if (bottom == null) return null
        ends += bottom
    }
    return ends
}

private fun lineBottomAtBodyOffset(textSegments: List<ArticleTextSegment>, offset: Int): Int? {
    var remaining = offset.coerceAtLeast(1)
    var result: Int? = null
    var index = 0
    while (result == null && index < textSegments.size) {
        val segment = textSegments[index]
        val length = segment.rendered.length
        if (length > 0) {
            if (remaining <= length) {
                result = lineBottomInSegment(segment, remaining - 1)
            } else {
                remaining -= length
            }
        }
        index += 1
    }
    return result ?: textSegments.lastOrNull()?.let { lineBottomInSegment(it, it.rendered.length - 1) }
}

private fun lineBottomInSegment(segment: ArticleTextSegment, offset: Int): Int? {
    val layout = segment.view.layout
    return layout?.let {
        val boundedOffset = offset.coerceIn(0, (segment.rendered.length - 1).coerceAtLeast(0))
        segment.view.top + segment.view.totalPaddingTop + it.getLineBottom(it.getLineForOffset(boundedOffset))
    }
}
