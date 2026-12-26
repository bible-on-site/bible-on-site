package com.tanah.daily929.dev.recitation

/** What the toolbar and selection-bar play buttons show. */
data class RecitationControlState(
    /** Whether recitation is offered at all. */
    val visible: Boolean,
    /** Whether a tap acts. */
    val enabled: Boolean,
    /** Whether a pack download replaces the button with a spinner. */
    val busy: Boolean,
    /** Pause glyph: bar-issued playback is sounding. */
    val pause: Boolean,
    /** Play glyph: a loaded request that a tap does not pause; otherwise headphones. */
    val resume: Boolean = false,
    /** Accessible state or unavailability reason. */
    val hint: String,
)

/** The reader facts the play buttons derive from. */
data class RecitationControlInputs(
    /** Recitation is switched on, catalogued and the reader shows pesukim. */
    val offered: Boolean,
    /** The displayed perek has a recording. */
    val hasTrack: Boolean,
    /** The installed text is loaded and equals the recorded text. */
    val textMatches: Boolean,
    /** The recording has approved word timings. */
    val ready: Boolean,
    /** The recording is installed. */
    val installed: Boolean,
    /** The bar offers the whole chapter. */
    val chapterSelection: Boolean,
    /** Some request, including a tapped word, owns the player. */
    val playing: Boolean,
    /** That request is one the bar issued and can pause. */
    val barIssued: Boolean,
    /** The player state. */
    val state: RecitationState,
    /** The displayed perek's pack is downloading. */
    val downloading: Boolean,
)

/** The toolbar button: always the whole chapter, which needs no word timings. */
fun RecitationControlInputs.headerState(): RecitationControlState =
    copy(chapterSelection = true).controlState()
        .copy(pause = false, resume = false, hint = "השמעת קריאת הפרק")

/** Derives the play button, including why it cannot act. */
fun RecitationControlInputs.controlState(): RecitationControlState {
    val wordsBlocked = !chapterSelection && !ready && !playing
    val busy = downloading || state == RecitationState.LOADING
    val playable = offered && !busy && hasTrack && (playing || (textMatches && !wordsBlocked))
    val pause = state == RecitationState.PLAYING && barIssued
    return RecitationControlState(
        visible = offered,
        enabled = playable,
        busy = downloading,
        pause = pause,
        resume = !pause && (state == RecitationState.PLAYING || state == RecitationState.PAUSED),
        hint = hint(playable, wordsBlocked),
    )
}

private fun RecitationControlInputs.hint(playable: Boolean, wordsBlocked: Boolean): String = when {
    state == RecitationState.LOADING -> "טוען את הקלטת הפרק..."
    downloading -> "מוריד את הקלטות הספר..."
    !hasTrack -> "אין הקלטה לפרק זה"
    !installed && playable -> "הורדת הקלטות הספר והשמעה"
    wordsBlocked -> "הקראת מילים ופסוקים אינה זמינה"
    playable -> "הקראה"
    else -> "ההקלטה אינה תואמת לטקסט המותקן"
}
