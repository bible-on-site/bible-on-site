package com.tanah.daily929.dev.shell.parasha

import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.parasha.AliyahLayer
import com.tanah.daily929.dev.parasha.MinhagPreferences
import com.tanah.daily929.dev.parasha.ScrollRow
import com.tanah.daily929.dev.parasha.TiqqunDivision

/** The notes and the room, in pixels, that a page leaves for them. */
internal class TiqqunMargin(val notes: TiqqunMarginNotes, val textSize: Float, val width: Float)

/**
 * What a tiqqun prints beside its rows: the Shabbat aliyot of the parasha read on its
 * own, in the reader's aliyah custom, and the perek and pasuk letters.
 */
internal class TiqqunMarginNotes private constructor(
    private val aliyot: Map<Pair<Int, Int>, List<String>>,
    private val perekNumber: (Int) -> Int?,
) {
    /** Builds the weekly parasha's notes in the reader's aliyah custom. */
    constructor(
        layers: List<AliyahLayer>,
        aliyahCustom: String,
        perekNumber: (Int) -> Int?,
    ) : this(
        layers
            .filter { it.schemeId == SHABBAT_SCHEME && it.readingKind == STANDALONE_READING }
            .let { shabbat ->
                val custom = MinhagPreferences.normalizeAliyahCustom(aliyahCustom)
                shabbat.firstOrNull { it.customId == custom } ?: shabbat.firstOrNull { it.customId == null }
            }
            ?.boundaries.orEmpty()
            .groupBy({ it.startPerekId to it.startPasuk }, { it.label }),
        perekNumber,
    )

    /** The lines beside [row], from the top: each aliyah, then the pesukim that begin in it. */
    fun linesFor(row: ScrollRow): List<String> {
        val starts = row.pasukStarts
        val pesukim = starts.joinToString(", ") { start ->
            val pasuk = Gematria.toLetters(start.pasuk)
            val perek = perekNumber(start.perekId).takeIf { start.pasuk == 1 }
            if (perek == null) pasuk else "${Gematria.toLetters(perek)} $pasuk"
        }
        return starts.flatMap { aliyot[it.perekId to it.pasuk].orEmpty() } +
            listOf(pesukim).filter { it.isNotEmpty() }
    }

    /** Factories for reading-specific note maps. */
    companion object {
        private const val SHABBAT_SCHEME = "shabbat"
        private const val STANDALONE_READING = "standalone"

        /** Empty notes for a Haftarah-only reading. */
        fun empty(perekNumber: (Int) -> Int?): TiqqunMarginNotes = TiqqunMarginNotes(emptyMap(), perekNumber)

        /**
         * Builds the active special-day division's notes. When more than two aliyot begin
         * at one coordinate, the website collapses them to `first-last` (for example
         * `ראשון-שלישי`); one or two labels stay separate.
         */
        fun forDivision(division: TiqqunDivision, perekNumber: (Int) -> Int?): TiqqunMarginNotes {
            val aliyot = division.aliyot
                .groupBy(
                    keySelector = { it.range.startPerekId to it.range.startPasuk },
                    valueTransform = { it.label },
                )
                .mapValues { (_, labels) ->
                    if (labels.size > 2) listOf("${labels.first()}-${labels.last()}") else labels
                }
            return TiqqunMarginNotes(aliyot, perekNumber)
        }
    }
}
