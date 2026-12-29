package com.tanah.daily929.dev.masora

import com.tanah.daily929.dev.recitation.DivisionPerekSlice

/** Playback identity and canonical slice order of a Masora unit. */
internal object MasoraRecitation {
    /** The recitation key of one Masora unit. */
    fun playbackKey(unit: MasoraUnit): String = "masora:${unit.unitId}"

    /** Every Masoretically bounded slice of [unit] in published reading order. */
    fun playbackSlices(unit: MasoraUnit): List<DivisionPerekSlice> =
        MasoraUnitText.perekSlicesForUnit(unit).map { slice ->
            DivisionPerekSlice(
                perekId = slice.perekId,
                startPasuk = slice.startPasuk,
                endPasuk = slice.endPasuk,
                startSegmentIndex = slice.startSegmentIndex,
                endSegmentIndex = slice.endSegmentIndex,
            )
        }
}
