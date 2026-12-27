package com.tanah.daily929.dev.recitation

private class TimedWord(val word: RecitationWord, val start: Double, val end: Double)

/**
 * Maps player positions to approved words. Without [ranges] the positions are
 * source times; with them the positions are those of the clip that joins the
 * ranges with [pauseMs] of silence.
 */
class RecitationTimeline(
    track: RecitationTrack?,
    ranges: List<RecitationRange>? = null,
    pauseMs: Double = 0.0,
) {
    private val sourceRanges = ranges ?: track?.let { listOf(RecitationRange(0.0, it.durationMs)) }.orEmpty()
    private val clipOffsets = sourceRanges.runningFold(0.0) { offset, range ->
        offset + range.endMs - range.startMs + pauseMs
    }

    private val words: List<TimedWord> = buildList {
        if (track == null || !track.isReady) return@buildList
        for ((index, range) in sourceRanges.withIndex()) {
            val cursor = clipOffsets[index]
            for (word in track.words) {
                val start = word.startMs ?: Double.NEGATIVE_INFINITY
                val end = word.endMs ?: Double.POSITIVE_INFINITY
                if (start >= range.startMs && end <= range.endMs) {
                    add(TimedWord(word, cursor + start - range.startMs, cursor + end - range.startMs))
                }
            }
        }
    }

    /** The word sounding at [positionMs], null between words. */
    fun wordAt(positionMs: Double): RecitationWord? {
        val timed = lastStartingBy { it.start <= positionMs } ?: return null
        return timed.word.takeIf { positionMs < timed.end }
    }

    /** The player position of [sourceMs], null when the source time is not part of the playback. */
    fun positionOf(sourceMs: Double): Double? =
        lastStartingBy { (it.word.startMs ?: 0.0) <= sourceMs }
            ?.takeIf { sourceMs < (it.word.endMs ?: 0.0) }
            ?.let { it.start + sourceMs - (it.word.startMs ?: 0.0) }

    /** Maps generated silence to the next audible interval, not to an omitted source gap. */
    internal fun sourcePosition(positionMs: Double): Double? {
        val index = sourceRanges.indices.firstOrNull { positionMs < clipOffsets[it] + sourceRanges[it].length }
        val range = index?.let(sourceRanges::get) ?: return sourceRanges.lastOrNull()?.endMs
        return (positionMs - clipOffsets[index] + range.startMs).coerceIn(range.startMs, range.endMs)
    }

    /** Maps a saved source time into the clip now generated with the current pause setting. */
    internal fun restoredPosition(sourceMs: Double): Double? {
        val index = sourceRanges.indices.firstOrNull { sourceMs < sourceRanges[it].endMs } ?: sourceRanges.lastIndex
        val range = sourceRanges.getOrNull(index) ?: return null
        return clipOffsets[index] + (sourceMs - range.startMs).coerceIn(0.0, range.length)
    }

    private fun lastStartingBy(started: (TimedWord) -> Boolean): TimedWord? {
        var low = 0
        var high = words.size
        while (low < high) {
            val middle = (low + high) / 2
            if (started(words[middle])) low = middle + 1 else high = middle
        }
        return words.getOrNull(low - 1)
    }
}

/** Which request owns the player and where continuous playback resumes. */
class RecitationCursor {
    /** `chapter:`, `verses:`, `pasuk:` or `word:` key of the active request. */
    var playingKey: String? = null
        private set

    private var continuous = false
    internal var bookmark: Pair<Int, Double>? = null
        private set

    /** A tapped word is a bookmark, not the bar's playback. */
    val barIssued: Boolean get() = playingKey?.startsWith("word:") == false

    /** Records the active request. */
    fun begin(key: String, continuous: Boolean) {
        playingKey = key
        this.continuous = continuous
    }

    /** Marks where the next continuous playback of [perekId] starts. */
    fun markResume(perekId: Int, sourceMs: Double) {
        bookmark = perekId to sourceMs
    }

    /** The bookmarked player position for a continuous playback of [perekId]. */
    fun pendingSeek(perekId: Int, continuous: Boolean, timeline: RecitationTimeline): Double? =
        bookmark?.takeIf { continuous && it.first == perekId }?.let { timeline.positionOf(it.second) }

    /** Natural end: a finished continuous playback drops the bookmark. */
    fun end() {
        if (continuous) {
            bookmark = null
        }
        stop()
    }

    /** Stops the request, keeping the bookmark. */
    fun stop() {
        playingKey = null
        continuous = false
    }

    /** Leaving the reader or the perek. */
    fun reset() {
        stop()
        bookmark = null
    }
}

private val RecitationRange.length: Double get() = endMs - startMs
