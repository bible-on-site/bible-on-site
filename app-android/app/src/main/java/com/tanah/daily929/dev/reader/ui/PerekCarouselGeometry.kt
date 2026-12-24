package com.tanah.daily929.dev.reader.ui

/**
 * Pure projection of carousel slot geometry. Positive drag offset moves all
 * content leftward; because perakim advance in Hebrew reading order on that
 * same leftward path, the next perek starts one width to the start side and
 * reaches the viewport as the offset grows.
 */
internal object PerekCarouselGeometry {

    /** The physical left edge of [perekId]'s page for the current position and drag offset. */
    fun pageLeft(position: Int, perekId: Int, width: Int, offsetX: Float): Int =
        ((perekId - position) * width - offsetX).toInt()
}
