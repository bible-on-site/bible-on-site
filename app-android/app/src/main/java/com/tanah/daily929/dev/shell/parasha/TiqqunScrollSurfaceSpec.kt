package com.tanah.daily929.dev.shell.parasha

import com.tanah.daily929.dev.parasha.ScrollColumn

/** Automation and assistive labels of one scroll surface. */
internal class TiqqunScrollAutomation(
    val spokenLabel: String,
    val parchmentResourceId: String,
    val rowResourcePrefix: String,
)

/** Facts of one scroll surface in the shared vertical reading column. */
internal class TiqqunScrollSurfaceSpec(
    val surfaceId: String,
    val columns: List<ScrollColumn>,
    val rowCount: Int,
    val contentTop: () -> Float,
    val trackTorahWinding: Boolean,
    val automation: TiqqunScrollAutomation,
)
