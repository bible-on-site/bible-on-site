package com.tanah.daily929.dev.shell.parasha

import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.parasha.AliyahLayer
import com.tanah.daily929.dev.parasha.MinhagPreferences
import com.tanah.daily929.dev.parasha.ScrollRow

/** The notes and the room, in pixels, that a page leaves for them. */
internal class TiqqunMargin(val notes: TiqqunMarginNotes, val textSize: Float, val width: Float)

/**
 * What a tiqqun prints beside its rows: the Shabbat aliyot of the parasha read on its
 * own, in the reader's aliyah custom, and the perek and pasuk letters.
 */
internal class TiqqunMarginNotes(
    layers: List<AliyahLayer>,
    aliyahCustom: String,
    private val perekNumber: (Int) -> Int?,
) {
    private val aliyot: Map<Pair<Int, Int>, List<String>> = layers
        .filter { it.schemeId == SHABBAT_SCHEME && it.readingKind == STANDALONE_READING }
        .let { shabbat ->
            val custom = MinhagPreferences.normalizeAliyahCustom(aliyahCustom)
            shabbat.firstOrNull { it.customId == custom } ?: shabbat.firstOrNull { it.customId == null }
        }
        ?.boundaries.orEmpty()
        .groupBy({ it.startPerekId to it.startPasuk }, { it.label })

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

    private companion object {
        const val SHABBAT_SCHEME = "shabbat"
        const val STANDALONE_READING = "standalone"
    }
}
