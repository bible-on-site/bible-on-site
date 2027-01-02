package com.tanah.daily929.dev.shell.parasha

import com.tanah.daily929.dev.parasha.HaftarahScroll

/** Everything needed to present the one visible Haftarah variant. */
internal class TiqqunHaftarahPresentation(
    val scrolls: List<HaftarahScroll>,
    val active: HaftarahScroll,
    val rowCount: Int,
    val contentTop: Float,
    val style: TiqqunPageStyle,
)
