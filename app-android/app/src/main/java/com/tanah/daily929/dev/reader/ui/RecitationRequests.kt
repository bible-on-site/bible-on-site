package com.tanah.daily929.dev.reader.ui

import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.ui.perushim.FocusedPlayState
import com.tanah.daily929.dev.recitation.RecitationControlInputs
import com.tanah.daily929.dev.recitation.RecitationControlState
import com.tanah.daily929.dev.recitation.RecitationEngine
import com.tanah.daily929.dev.recitation.RecitationLibrary
import com.tanah.daily929.dev.recitation.RecitationRange
import com.tanah.daily929.dev.recitation.RecitationRequest
import com.tanah.daily929.dev.recitation.RecitationState
import com.tanah.daily929.dev.recitation.RecitationTrack
import com.tanah.daily929.dev.recitation.controlState

/** Which request each reader gesture issues against the displayed perek. */
internal class RecitationRequests(
    private val surface: PerekReaderSurface,
    private val library: RecitationLibrary,
    private val engine: RecitationEngine,
    private val chapterSelection: () -> Boolean,
) {
    private var matched: Pair<List<Pasuk>, Boolean>? = null

    /** Whether recitation is offered in the current reading mode. */
    val enabled: Boolean
        get() = surface.preferences.qriynotEnabled && library.available &&
            !surface.controller.modes.tikkunKorimEnabled

    private val pasukim: List<Pasuk>?
        get() {
            val state = surface.controller.loads.loadState(surface.displayedPerekId)
            return (state as? PerekReaderController.LoadState.Loaded)?.payload?.pesukim
        }

    private val track: RecitationTrack? get() = library.track(surface.displayedPerekId)

    private val readyTrack: RecitationTrack? get() = track?.takeIf { it.isReady }

    private val textMatches: Boolean
        get() {
            val current = track
            val text = pasukim
            if (current == null || text == null) return false
            val known = matched?.takeIf { it.first === text }
                ?: (text to current.matches(text)).also { matched = it }
            return known.second
        }

    /** Whether tapping words of the focused pasuk plays them. */
    fun canPlayWords(): Boolean {
        val current = track?.takeIf { it.isReady && library.isInstalled(it.perekId) }
        return enabled && current != null && textMatches
    }

    /** Whether the focused view offers [pasuk] as a whole. */
    fun canPlayPasuk(pasuk: Pasuk): Boolean = enabled && readyTrack?.pasukRange(pasuk.pasukNum) != null && textMatches

    /** The focused play button state, null while recitation is not offered. */
    fun playState(pasuk: Pasuk): FocusedPlayState? =
        if (enabled) FocusedPlayState(engine.downloadingPerekId == pasuk.perekId) else null

    /** Plays exactly [pasuk]; only deliberate play buttons opt into a pack download. */
    fun playPasuk(pasuk: Pasuk, downloadIfMissing: Boolean = false, focusStarted: Boolean = false) {
        val range = readyTrack?.pasukRange(pasuk.pasukNum)
        if (range != null && canPlayPasuk(pasuk)) {
            play(
                "pasuk:${surface.displayedPerekId}:${pasuk.pasukNum}",
                ranges = listOf(range),
                resumeFromMs = range.startMs,
                downloadIfMissing = downloadIfMissing,
                focusStarted = focusStarted,
            )
        }
    }

    /** Plays one tapped word and bookmarks it for the next continuous playback. */
    fun playWord(pasukNum: Int, segment: Int) {
        val word = track?.wordsOf(pasukNum)?.firstOrNull { it.segment == segment }
        val start = word?.startMs
        val end = word?.endMs
        if (start != null && end != null && canPlayWords()) {
            play(
                "word:${surface.displayedPerekId}:$pasukNum:$segment",
                ranges = listOf(RecitationRange(start, end)),
                resumeFromMs = start,
            )
        }
    }

    /** Opening the focused pasuk resumes its paused preview, keeps other audio, or previews it. */
    fun focusOpened(pasuk: Pasuk) {
        val key = engine.cursor.playingKey
        if (key == null) {
            playPasuk(pasuk, focusStarted = true)
        } else if (engine.state == RecitationState.PAUSED &&
            key == "pasuk:${surface.displayedPerekId}:${pasuk.pasukNum}"
        ) {
            engine.toggle()
        }
    }

    /** The selection-bar button: pause or resume, else the selection, else the chapter. */
    fun playFromBar() {
        if (toggleBarPlayback()) return
        val numbers = surface.controller.selectedPasukNums.sorted()
        if (chapterSelection() || engine.cursor.playingKey != null || numbers.isEmpty()) {
            playChapter()
        } else {
            val ranges = numbers.mapNotNull { readyTrack?.pasukRange(it) }
            if (ranges.size == numbers.size) {
                play(
                    "verses:${surface.displayedPerekId}:${numbers.joinToString(",")}",
                    ranges = ranges,
                    downloadIfMissing = true,
                )
            }
        }
    }

    /** The toolbar button: the whole chapter from the top, or pause and resume. */
    fun playChapter() {
        if (!toggleBarPlayback()) {
            play("chapter:${surface.displayedPerekId}", downloadIfMissing = true)
        }
    }

    /** The toolbar and selection-bar button state. */
    fun controlState(): RecitationControlState {
        val current = track
        return RecitationControlInputs(
            offered = enabled,
            hasTrack = current != null,
            textMatches = textMatches,
            ready = current?.isReady == true,
            installed = current != null && library.isInstalled(current.perekId),
            chapterSelection = chapterSelection(),
            playing = engine.cursor.playingKey != null,
            barIssued = engine.cursor.barIssued,
            state = engine.state,
            downloading = engine.downloadingPerekId == surface.displayedPerekId,
        ).controlState()
    }

    private fun toggleBarPlayback(): Boolean {
        val active = engine.cursor.barIssued && engine.state != RecitationState.IDLE
        if (active) engine.toggle()
        return active
    }

    private fun play(
        key: String,
        ranges: List<RecitationRange>? = null,
        resumeFromMs: Double? = null,
        downloadIfMissing: Boolean = false,
        focusStarted: Boolean = false,
    ) {
        val text = pasukim
        if (text != null && enabled) {
            engine.play(
                RecitationRequest(key, surface.displayedPerekId, text, ranges, resumeFromMs),
                downloadIfMissing,
                focusStarted,
            )
        }
    }
}
