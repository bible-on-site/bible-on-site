package com.tanah.daily929.dev.catalog

import com.tanah.daily929.dev.calendar.Gematria

/**
 * One perek of the 929 catalog exactly as the home screen and reader-resolution
 * logic consume it. [perekNumber] is the display ordinal inside its context —
 * the additional split (שמואל ב ג) when the sefer splits, otherwise the sefer.
 */
data class CatalogPerek(
    /** Global perek id in the 929 ordering (1-929). */
    val perekId: Int,
    /** Owning sefer id in `tanah_sefer`. */
    val seferId: Int,
    /** Hebrew sefer name, for example שמואל. */
    val seferName: String,
    /** Display ordinal inside the additional split or the sefer. */
    val perekNumber: Int,
    /** Split-book additional as a gematria number (1=א, 2=ב, 70=ע, 50=נ), null when unsplit. */
    val additional: Int?,
    /** Perek header line (for example the פרק כג theme line), empty when absent. */
    val header: String,
    /** Count of pesukim with content in the perek. */
    val pasukCount: Int,
)

/** Which perek the featured card resolves to, mirroring `GetHomePerek`. */
data class HomePerekResolution(
    /** The resolved perek, or null when the catalog lacks it entirely. */
    val perek: CatalogPerek?,
    /** Whether the resolution came from the last-learnt preference rather than today's schedule. */
    val isLastLearnt: Boolean,
)

/**
 * Immutable in-memory perek catalog loaded from the bundled tanah database.
 * Lookup and formatting are pure computation over the loaded rows.
 */
class PerekCatalog(
    /** Perakim by global id in load order. */
    val perakim: Map<Int, CatalogPerek>,
) {
    /** The perek with [perekId], or null when absent from the catalog. */
    fun getPerek(perekId: Int): CatalogPerek? = perakim[perekId]

    /**
     * Display source string for a perek: `בראשית א`, `שמואל א ג` — the additional
     * letter precedes the perek numeral exactly as the reference formats it.
     */
    fun perekSource(perekId: Int): String? {
        val perek = perakim[perekId] ?: return null
        val additionalPart = perek.additional?.let { "${Gematria.toLetters(it)} " }.orEmpty()
        return "${perek.seferName} $additionalPart${Gematria.toLetters(perek.perekNumber)}"
    }

    /**
     * Featured-card resolution mirroring `GetHomePerek`: last-learnt wins only
     * in last-learnt mode with a valid stored perek; everything else resolves
     * to today's scheduled perek.
     */
    fun homePerekResolution(perekToLoadMode: Int, lastLearntPerek: Int?, todaysPerekId: Int): HomePerekResolution {
        if (perekToLoadMode == PEREK_TO_LOAD_LAST_LEARNT && lastLearntPerek != null) {
            perakim[lastLearntPerek]?.let { return HomePerekResolution(it, true) }
        }
        return HomePerekResolution(perakim[todaysPerekId], false)
    }

    /** Constants of the featured-card resolution program. */
    companion object {
        /** `perekToLoad` preference value resolving the featured card to today's scheduled perek. */
        const val PEREK_TO_LOAD_TODAYS = 0

        /** `perekToLoad` preference value resolving the featured card to the last learnt perek. */
        const val PEREK_TO_LOAD_LAST_LEARNT = 1
    }
}
