package com.tanah.daily929.dev.parasha

import com.tanah.daily929.dev.recitation.DivisionPerekSlice
import com.tanah.daily929.dev.recitation.DivisionRangeEndpoint
import com.tanah.daily929.dev.recitation.DivisionRecitationPlanner

/** Parasha reading-unit recitation identity and canonical slice ordering. */
internal object ParashaRecitation {
    /** One stable playback key for the whole unit queue. */
    fun playbackKey(unit: ParashaUnit): String = "parasha:${unit.unitId}"

    /** Torah slices first, then every visible Haftarah variant in its published reading order. */
    fun playbackSlices(unit: ParashaUnit, haftaraCustom: String): List<DivisionPerekSlice> =
        slicesOf(unit.torahRange) + MinhagPreferences.visibleHaftarot(unit.haftarot, haftaraCustom)
            .flatMap { reading -> reading.ranges.flatMap(::slicesOf) }

    private fun slicesOf(range: ScriptureRange): List<DivisionPerekSlice> = DivisionRecitationPlanner.slicesForRange(
        start = DivisionRangeEndpoint(range.startPerekId, range.startPasuk, range.startSegmentIndex),
        end = DivisionRangeEndpoint(range.endPerekId, range.endPasuk, range.endSegmentIndex),
    )
}
