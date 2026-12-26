package com.tanah.daily929.dev.reader.ui

/**
 * Whether following the recitation has to move the page: false while the row is
 * fully on screen, or is taller than the viewport and already fills it.
 */
internal fun rowNeedsFollow(rowTop: Int, rowBottom: Int, viewportTop: Int, viewportBottom: Int): Boolean {
    val inside = rowTop >= viewportTop && rowBottom <= viewportBottom
    val fills = rowTop <= viewportTop && rowBottom >= viewportBottom
    return !inside && !fills
}
