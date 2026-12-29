package com.tanah.daily929.dev.recitation

import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment

/** Runs the planner against compact in-memory division fixtures. */
internal fun planDivisionRecitation(
    slices: List<DivisionPerekSlice>,
    text: Map<Int, List<Pasuk>>,
    tracks: Map<Int, RecitationTrack>,
    installed: Set<Int> = tracks.keys,
    versePause: Boolean = false,
): List<DivisionRecitationSegment> = DivisionRecitationPlanner.plan(
    slices = slices,
    pasukimFor = { text[it].orEmpty() },
    trackFor = tracks::get,
    isInstalled = installed::contains,
    versePause = versePause,
)

/** Builds canonical pesukim whose qri segments are the recording identity words. */
internal fun plannerPasukim(perekId: Int, pasukWords: List<List<String>>): List<Pasuk> =
    pasukWords.mapIndexed { index, words ->
        Pasuk(
            perekId,
            index + 1,
            words.joinToString(""),
            words.map { PasukSegment(PasukSegment.Type.QRI, it, null) },
        )
    }

/** Builds a recording whose approved words follow the canonical segment order. */
internal fun plannerTrack(perekId: Int, pasukim: List<Pasuk>, ready: Boolean = true): RecitationTrack {
    val canonical = pasukim.flatMap { pasuk ->
        pasuk.segments.mapIndexed { index, segment ->
            RecitationWord(pasuk.pasukNum, index + 1, segment.value)
        }
    }
    val timed = canonical.mapIndexed { index, word ->
        word.copy(startMs = (index + 1) * 100.0, endMs = (index + 2) * 100.0)
    }
    val textHash = sha256Hex(canonical.joinToString("\n") { "${it.pasuk}:${it.segment}:${it.text}" }.toByteArray())
    return RecitationTrack(
        perekId = perekId,
        audioUrl = "https://example.org/recordings/${perekId}_record.mp3",
        audioSha256 = sha256Hex("audio-$perekId".toByteArray()),
        textSha256 = textHash,
        durationMs = (timed.size + 1) * 100.0,
        alignmentStatus = if (ready) ALIGNMENT_READY else "pending",
        words = if (ready) timed else emptyList(),
    )
}
