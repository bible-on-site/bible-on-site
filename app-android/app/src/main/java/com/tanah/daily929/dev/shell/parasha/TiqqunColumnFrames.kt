package com.tanah.daily929.dev.shell.parasha

/** The place of one side of a column on its page, in pixels. */
internal class TiqqunColumnFrame(val right: Float, val top: Float, val width: Float, val letterSize: Float) {
    val rowHeight = letterSize * TIQQUN_ROW_HEIGHT_EMS
}

/** Places of the pointed and written columns on one page. */
internal class TiqqunColumnFrames(val pointed: TiqqunColumnFrame?, val written: TiqqunColumnFrame?)

/** Lays out one column width inside the page margins; both modes keep the same column width. */
internal fun tiqqunColumnFrames(
    view: TiqqunView,
    canvasWidth: Float,
    letterSize: Float,
    noteWidth: Float,
): TiqqunColumnFrames {
    val width = letterSize * TIQQUN_COLUMN_EMS
    val top = letterSize * TOP_MARGIN_EMS
    val right = canvasWidth - noteWidth
    val pointed = if (view == TiqqunView.SCROLL) null else TiqqunColumnFrame(right, top, width, letterSize)
    val writtenRight = if (view == TiqqunView.BOTH) right - width - letterSize * SIDE_GAP_EMS else right
    val written = if (view == TiqqunView.POINTED) null else TiqqunColumnFrame(writtenRight, top, width, letterSize)
    return TiqqunColumnFrames(pointed, written)
}

internal const val TIQQUN_COLUMN_EMS = 19.5f
internal const val SIDE_GAP_EMS = 1.6f
internal const val TOP_MARGIN_EMS = 1.6f
internal const val NOTE_MARGIN_DP = 34
