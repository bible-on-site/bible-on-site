package com.tanah.daily929.dev.shell.parasha

import androidx.compose.ui.unit.Dp
import com.tanah.daily929.dev.parasha.HaftarahScroll
import com.tanah.daily929.dev.parasha.MinhagPreferences

/** Everything needed to present the one visible Haftarah variant. */
internal class TiqqunHaftarahPresentation(
    val scrolls: List<HaftarahScroll>,
    val active: HaftarahScroll,
    val rowCount: Int,
    val contentTop: () -> Float,
    val style: TiqqunPageStyle,
)

/** Presentation facts of the visible Haftarah variant, or null when none can be drawn. */
internal fun tiqqunHaftarahPresentation(
    scrolls: List<HaftarahScroll>,
    active: HaftarahScroll?,
    rowCount: Int,
    style: TiqqunPageStyle?,
    contentTop: () -> Float,
): TiqqunHaftarahPresentation? {
    if (active == null || rowCount <= 0 || style == null) return null
    return TiqqunHaftarahPresentation(scrolls, active, rowCount, contentTop, style)
}

/** Resolves explicit selection, reader custom, then first variant exactly as the weekly reader does. */
internal fun findShownHaftarah(state: TiqqunState, chosenId: String?, custom: String): HaftarahScroll? {
    val ids = state.haftarahScrolls.map { it.reading.id }
    val selectedId = MinhagPreferences.selectedHaftarahScrollId(ids, chosenId, custom)
    return state.haftarahScrolls.firstOrNull { it.reading.id == selectedId }
}

/** Fits the shorter Haftarah scroll's page to the number of rows in its tallest column. */
internal fun haftarahStyle(
    availableWidth: Dp,
    view: TiqqunView,
    rowCount: Int,
    ink: TiqqunInk,
): TiqqunPageStyle? {
    if (rowCount <= 0) return null
    val page = tiqqunPageSize(availableWidth, view, rowCount)
    return TiqqunPageStyle(view, page, ink.inputs, ink.notes)
}
