package com.tanah.daily929.dev.articles

internal fun readableBlockEnds(rendered: CharSequence): List<Int> = buildList {
    var offset = 0
    for (line in rendered.splitToSequence('\n')) {
        if (line.any(Char::isLetterOrDigit)) add(offset + line.trimEnd().length)
        offset += line.length + 1
    }
}

/**
 * Concatenates independently counted rendered fragments without letting the
 * trailing partial line of one fragment merge into the next fragment. This
 * mirrors the reference counter, whose input is each split HTML view rather
 * than one joined article string.
 */
internal fun segmentedReadableBlockEnds(renderedSegments: List<CharSequence>): List<Int> = buildList {
    var base = 0
    for (segment in renderedSegments) {
        readableBlockEnds(segment).forEach { end -> add(base + end) }
        base += segment.length
    }
}
