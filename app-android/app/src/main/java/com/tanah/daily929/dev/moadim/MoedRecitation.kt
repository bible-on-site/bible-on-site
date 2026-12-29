package com.tanah.daily929.dev.moadim

import com.tanah.daily929.dev.recitation.DivisionPerekSlice
import com.tanah.daily929.dev.recitation.DivisionRangeEndpoint
import com.tanah.daily929.dev.recitation.DivisionRecitationPlanner

/** Playback identity and canonical slice order of Moadim units and sections. */
internal object MoedRecitation {
    /** The recitation key of a whole moed. */
    fun playbackKey(moed: Moed): String = "moed:${moed.id}"

    /** The recitation key of one labelled section of [moed]. */
    fun sectionPlaybackKey(moed: Moed, sectionId: Int): String = "${playbackKey(moed)}:s$sectionId"

    /** Every valid slice of [section] in published range order. */
    fun playbackSlices(section: MoedSection): List<DivisionPerekSlice> =
        section.ranges.orEmpty().filter(MoedRange::isValid).sortedBy { it.position }.flatMap { range ->
            DivisionRecitationPlanner.slicesForRange(
                start = DivisionRangeEndpoint(range.perekIdStart, range.pasukStart),
                end = DivisionRangeEndpoint(range.perekIdEnd, range.pasukEnd),
            )
        }

    /** Every valid slice of [moed], ordered by section then range. */
    fun playbackSlices(moed: Moed): List<DivisionPerekSlice> =
        moed.sections.orEmpty().sortedBy { it.position }.flatMap(::playbackSlices)
}
