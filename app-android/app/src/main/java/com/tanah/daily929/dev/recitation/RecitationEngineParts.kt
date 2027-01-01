package com.tanah.daily929.dev.recitation

import java.io.File
import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicBoolean

private const val HIGHLIGHT_TICK_MS = 25L
private const val FOCUS_LINGER_MS = 500L

/** What a request plays: the whole file, or a clip of approved intervals. */
internal class RecitationPlan(
    private val request: RecitationRequest,
    private val track: RecitationTrack,
    private val ranges: List<RecitationRange>?,
    /** Inter-pasuk silence baked into the clip, in source milliseconds. */
    val pauseMs: Double,
) {
    /** The playable file; fails for changed text or unapproved intervals. Background lane. */
    fun prepare(library: RecitationLibrary, clipper: RecitationClipper): File {
        require(track.matches(request.pasukim)) { "Recording does not match the installed text." }
        val source = library.audioFile(track)
        if (ranges == null) return source
        require(track.isReady && ranges.all(track::approves)) { "Unapproved interval." }
        return clipper.clip(track, source, ranges, pauseMs)
    }

    /** The word timeline of the prepared file. */
    fun timeline(): RecitationTimeline = RecitationTimeline(track, ranges, pauseMs)

    companion object {
        /** Applies the pause preference to [request]. */
        fun of(request: RecitationRequest, track: RecitationTrack, settings: RecitationSettings): RecitationPlan {
            val pausePreference = settings.recitationVersePauseMs
            val ranges = request.ranges
                ?: track.pasukRanges().takeIf { pausePreference >= 0 && track.isReady }
            // Silence is generated in source time, so scaling keeps its wall-clock length.
            val pauseMs = if (pausePreference >= 0 && (ranges?.size ?: 0) > 1) {
                pausePreference * settings.recitationSpeed
            } else {
                0.0
            }
            return RecitationPlan(request, track, ranges, pauseMs)
        }
    }
}

/** Playback callbacks of one opened recitation file, grouped so the deck signature stays readable. */
internal data class RecitationDeckCallbacks(
    val onReady: () -> Unit,
    val onEnd: () -> Unit,
    val onError: () -> Unit,
)

/** The loaded player with its state and word highlight. */
internal class RecitationDeck(
    private val player: RecitationPlayer,
    private val scheduler: RecitationScheduler,
    private val settings: RecitationSettings,
    private val onWord: (Int, RecitationWord?) -> Unit,
) {
    /** Current player state. */
    var state = RecitationState.IDLE

    /** Bumped by every [halt] so stale background work and callbacks are dropped. */
    var generation = 0
        private set

    private var timeline = RecitationTimeline(null)
    val sourcePosition: Double? get() = timeline.sourcePosition(player.positionMs)
    private var perekId = 0
    private var word: RecitationWord? = null
    private val highlightTick = object : Runnable {
        override fun run() {
            if (state != RecitationState.PLAYING) return
            show(timeline.wordAt(player.positionMs))
            scheduler.postDelayed(this, HIGHLIGHT_TICK_MS)
        }
    }

    /** Opens [file] of [perek]; callbacks of a superseded file are ignored. */
    fun open(
        perek: Int,
        file: File,
        loaded: RecitationTimeline,
        callbacks: RecitationDeckCallbacks,
    ) {
        timeline = loaded
        perekId = perek
        val current = generation
        fun ifCurrent(action: () -> Unit): () -> Unit = { if (current == generation) action() }
        player.open(file, ifCurrent(callbacks.onReady), ifCurrent(callbacks.onEnd), ifCurrent(callbacks.onError))
    }

    /** Starts or resumes with the current preferences. */
    fun play() {
        player.setVolume(settings.recitationVolume.toFloat())
        player.play(settings.recitationSpeed.toFloat())
        state = RecitationState.PLAYING
        scheduler.cancel(highlightTick)
        highlightTick.run()
    }

    /** Pauses, keeping the highlight. */
    fun pause() {
        player.pause()
        state = RecitationState.PAUSED
        scheduler.cancel(highlightTick)
    }

    fun showPaused(positionMs: Double) {
        state = RecitationState.PAUSED
        show(timeline.wordAt(positionMs))
    }

    /** Applies live speed and volume. */
    fun applySettings() {
        player.setVolume(settings.recitationVolume.toFloat())
        if (state == RecitationState.PLAYING) {
            player.setSpeed(settings.recitationSpeed.toFloat())
        }
    }

    /** Closes the loaded file. */
    fun halt() {
        generation++
        scheduler.cancel(highlightTick)
        player.stop()
        state = RecitationState.IDLE
        show(null)
        timeline = RecitationTimeline(null)
    }

    private fun show(next: RecitationWord?) {
        if (next === word) return
        word = next
        onWord(perekId, next)
    }
}

/** Pending perek requests of one continuous division-unit playback. */
internal class RecitationUnitQueue {
    private val requests = ArrayDeque<RecitationRequest>()

    /** Whether the active unit playback uses continuous-playback cursor semantics. */
    var continuous = false
        private set

    /** Replaces the pending queue and returns its first segment, or null when empty. */
    fun replace(continuous: Boolean, segments: List<RecitationRequest>): RecitationRequest? {
        clear()
        val first = segments.firstOrNull() ?: return null
        requests.addAll(segments.drop(1))
        this.continuous = continuous
        return first
    }

    /** The next pending segment without consuming it. */
    fun peek(): RecitationRequest? = requests.firstOrNull()

    /** Removes the next pending segment, or null at the natural end of the unit. */
    fun next(): RecitationRequest? = requests.removeFirstOrNull()

    /** Drops every pending segment and the continuous-playback marker. */
    fun clear() {
        requests.clear()
        continuous = false
    }
}

/** Warms the next queued clip while the current one plays, then hands it to the real playback path. */
internal class RecitationQueuePrefetcher(
    private val library: RecitationLibrary,
    private val settings: RecitationSettings,
    private val platform: RecitationPlatform,
) {
    private class Prepared(
        val request: RecitationRequest,
        val file: File,
        val versePauseMs: Int,
        val speed: Double,
    )

    private var generation = 0
    private var running = false
    private var runningRequest: RecitationRequest? = null
    private var pending: RecitationRequest? = null
    private var prepared: Prepared? = null

    /**
     * Starts the background preparation of [next]; failures simply retry on the real path.
     * A reset cannot cancel clipping already in flight, so the newest warm request waits
     * for that stale work to drain instead of being dropped behind it.
     */
    fun warm(next: RecitationRequest?) {
        pending = next
        startPending()
    }

    private fun startPending() {
        if (running) return
        val next = pending ?: return
        pending = null
        val track = library.track(next.perekId)
        if (track != null) startWarm(next, track)
    }

    private fun startWarm(next: RecitationRequest, track: RecitationTrack) {
        val plan = RecitationPlan.of(next, track, settings)
        val versePauseMs = settings.recitationVersePauseMs
        val speed = settings.recitationSpeed
        val warmGeneration = generation
        running = true
        runningRequest = next
        platform.background.execute {
            val file = runCatching { plan.prepare(library, platform.clipper) }.getOrNull()
            platform.main.execute {
                running = false
                runningRequest = null
                if (warmGeneration == generation && file != null) {
                    prepared = Prepared(next, file, versePauseMs, speed)
                }
                startPending()
            }
        }
    }

    /** Takes the warmed file when it belongs to [request] and matches the live pause shaping. */
    fun take(request: RecitationRequest): File? {
        val warmed = prepared
        prepared = null
        if (pending === request) pending = null
        if (warmed?.request === request || runningRequest === request) {
            // The request is opening now; any still-running preparation of it is stale.
            generation++
        }
        return warmed?.takeIf {
            it.request === request &&
                it.versePauseMs == settings.recitationVersePauseMs &&
                it.speed == settings.recitationSpeed
        }?.file
    }

    /** Drops warmed or queued work whose playback queue was cancelled. */
    fun clear() {
        generation++
        pending = null
        prepared = null
    }
}

/** Audio focus held while audible and across gaps, released after a short linger. */
internal class RecitationFocusHold(
    private val focus: RecitationFocus,
    private val scheduler: RecitationScheduler,
) {
    private var held = false
    private val abandon = Runnable { release() }

    /** Whether focus is still held, including the short post-playback linger. */
    val active: Boolean get() = held

    /** Takes or keeps focus; a later loss runs [onLost]. */
    fun claim(onLost: () -> Unit): Boolean {
        scheduler.cancel(abandon)
        if (!held) {
            held = focus.claim {
                // A lost focus must be requested again before the next playback.
                release()
                onLost()
            }
        }
        return held
    }

    /** Releases after the linger unless claimed again. */
    fun idle() {
        if (!held) return
        scheduler.cancel(abandon)
        scheduler.postDelayed(abandon, FOCUS_LINGER_MS)
    }

    /** Releases now. */
    fun release() {
        scheduler.cancel(abandon)
        if (held) {
            held = false
            focus.abandon()
        }
    }
}

/** At most one download-then-play; a newer perek replaces it, the same perek joins it. */
internal class RecitationDownloads(
    private val library: RecitationLibrary,
    private val background: Executor,
    private val main: Executor,
) {
    private class Pending(var request: RecitationRequest) {
        val cancelled = AtomicBoolean()
    }

    private var pending: Pending? = null

    /** The perek being downloaded. */
    val perekId: Int? get() = pending?.request?.perekId

    /** Installs the pack of [request]; [done] receives the latest request, or null on failure. */
    fun install(request: RecitationRequest, done: (RecitationRequest?) -> Unit) {
        val running = pending
        if (running != null && running.request.perekId == request.perekId) {
            running.request = request
            return
        }
        cancel()
        val next = Pending(request)
        pending = next
        background.execute {
            val installed = runCatching { library.download(request.perekId, next.cancelled::get) }.isSuccess
            main.execute {
                if (pending === next) {
                    pending = null
                    done(next.request.takeIf { installed })
                }
            }
        }
    }

    /** Cancels the pending download. */
    fun cancel() {
        pending?.cancelled?.set(true)
        pending = null
    }

    /** Cancels a `pasuk:` request, which only the focused view downloads; the bar's requests stay. */
    fun cancelIfSinglePasuk(): Boolean {
        val focused = pending?.request?.key?.startsWith("pasuk:") == true
        if (focused) cancel()
        return focused
    }
}
