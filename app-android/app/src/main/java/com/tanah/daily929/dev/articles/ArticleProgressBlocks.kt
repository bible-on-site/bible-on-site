package com.tanah.daily929.dev.articles

internal fun readableBlockEnds(rendered: CharSequence): List<Int> = buildList {
    var offset = 0
    for (line in rendered.splitToSequence('\n')) {
        if (line.any(Char::isLetterOrDigit)) add(offset + line.trimEnd().length)
        offset += line.length + 1
    }
}
