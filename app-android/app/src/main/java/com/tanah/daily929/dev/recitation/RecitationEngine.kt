package com.tanah.daily929.dev.recitation

import com.tanah.daily929.dev.reader.data.Pasuk
import java.io.File
import java.util.concurrent.Executor

/** The one platform audio player. Every method and callback runs on the main lane. */
interface RecitationPlayer {
    /** Current position of the open file. */
    val positionMs: Double

    /** Opens [file]; [onReady] precedes [play], [onEnd] and [onError] are terminal. */
    fun open(file: File, onReady: () -> Unit, onEnd: () -> Unit, onError: () -> Unit)

    /** Starts or resumes at [speed]. */
    fun play(speed: Float)

    /** Pauses. */
    fun pause()

    /** Seeks the open file. */
    fun seekTo(positionMs: Double)

    /** Applies the playback speed while playing. */
    fun setSpeed(speed: Float)

    /** Applies the volume. */
    fun setVolume(volume: Float)

    /** Closes the open file. */
    fun stop()

    /** Releases decoder resources. */
    fun release()
}

/** Derives the clip of approved intervals; runs on a background lane. */
fun interface RecitationClipper {
    /** Returns a playable file holding [ranges] of [source] joined by [pauseMs] of silence. */
    fun clip(track: RecitationTrack, source: File, ranges: List<RecitationRange>, pauseMs: Double): File
}

/** Platform audio focus. */
interface RecitationFocus {
    /** Takes focus; false when the platform refuses. */
    fun claim(onLost: () -> Unit): Boolean

    /** Gives focus back. */
    fun abandon()
}

/** Delayed main-lane work. */
interface RecitationScheduler {
    /** Runs [task] after [delayMs]. */
    fun postDelayed(task: Runnable, delayMs: Long)

    /** Cancels a pending [task]. */
    fun cancel(task: Runnable)
}

/** Live playback preferences. */
interface RecitationSettings {
    /** 0.5 to 2. */
    val recitationSpeed: Double

    /** 0 to 1. */
    val recitationVolume: Double

    /** -1 keeps the recording's pauses, otherwise wall-clock milliseconds. */
    val recitationVersePauseMs: Int
}

/** One playback request. */
class RecitationRequest(
    /** `chapter:`, `verses:`, `pasuk:` or `word:` identity. */
    val key: String,
    /** Perek to play. */
    val perekId: Int,
    /** The installed text of the perek. */
    val pasukim: List<Pasuk>,
    /** Intervals to play; null plays the whole chapter. */
    val ranges: List<RecitationRange>? = null,
    /** Source time the next continuous playback resumes from. */
    val resumeFromMs: Double? = null,
) {
    internal var savedPlayback: RecitationResumePoint? = null
}

/** Player states the reader renders. */
enum class RecitationState {
    /** Nothing loaded. */
    IDLE,

    /** Preparing audio. */
    LOADING,

    /** Audible. */
    PLAYING,

    /** Paused. */
    PAUSED,
}

/** Why a request produced no audio. */
enum class RecitationFailure {
    /** The recording is missing or damaged. */
    AUDIO,

    /** The device cannot play it. */
    DEVICE,

    /** The sefer pack could not be installed. */
    DOWNLOAD,
}

/** The platform edges of the engine. */
class RecitationPlatform(
    /** The player. */
    val player: RecitationPlayer,
    /** The clip maker. */
    val clipper: RecitationClipper,
    /** Audio focus. */
    val focus: RecitationFocus,
    /** Delayed main-lane work. */
    val scheduler: RecitationScheduler,
    /** File and decode lane. */
    val background: Executor,
    /** Main lane. */
    val main: Executor,
)

/**
 * The recitation playback state machine. Confined to the main lane; a newer
 * request or a stop supersedes any background work still running.
 */
class RecitationEngine(
    private val library: RecitationLibrary,
    private val settings: RecitationSettings,
    private val platform: RecitationPlatform,
) {
    /** Reader-facing changes. */
    interface Listener {
        /** State, download or availability changed. */
        fun onRecitationChanged()

        /** The sounding word changed. */
        fun onRecitingWord(perekId: Int, word: RecitationWord?)

        /** A request failed. */
        fun onRecitationFailed(failure: RecitationFailure)
    }

    /** The active listener. */
    var listener: Listener? = null

    /** Which request owns the player. */
    val cursor = RecitationCursor()

    private val deck = RecitationDeck(platform.player, platform.scheduler, settings) { perekId, word ->
        listener?.onRecitingWord(perekId, word)
    }
    private val focus = RecitationFocusHold(platform.focus, platform.scheduler)
    private val downloads = RecitationDownloads(library, platform.background, platform.main)
    private val queue = RecitationUnitQueue()
    private val queuePrefetch = RecitationQueuePrefetcher(library, settings, platform)
    private var active: RecitationRequest? = null

    /** Inter-pasuk silence of the clip behind the active request. */
    private var bakedPauseMs = 0.0

    /** Starts the next queued segment, or closes the unit at its natural end. */
    private val advanceQueue: () -> Unit = {
        val next = queue.next()
        if (next != null) {
            start(next, continuous = queue.continuous, beginCursor = false)
        } else {
            queue.clear()
            deck.halt()
            active = null
            cursor.end()
            focus.idle()
            listener?.onRecitationChanged()
        }
    }

    internal val resumePoint: RecitationResumePoint?
        get() {
            val request = active ?: return null
            val saved = request.savedPlayback
            val sourceMs = if (state == RecitationState.LOADING) {
                saved?.sourceMs ?: request.ranges?.firstOrNull()?.startMs
                    ?: cursor.bookmark?.takeIf { it.first == request.perekId }?.second
            } else {
                deck.sourcePosition
            }
            val playing = when (state) {
                RecitationState.LOADING -> saved?.playing != false
                else -> state == RecitationState.PLAYING
            }
            return RecitationResumePoint(request.key, sourceMs ?: 0.0, playing)
        }

    /** Current player state. */
    val state: RecitationState get() = deck.state

    /** The perek whose sefer pack is downloading. */
    val downloadingPerekId: Int? get() = downloads.perekId

    /**
     * Plays [request], toggling pause when it is already the active one. With
     * [downloadIfMissing] an uninstalled recording is installed first.
     */
    fun play(request: RecitationRequest, downloadIfMissing: Boolean = false) {
        request.resumeFromMs?.let { cursor.markResume(request.perekId, it) }
        if (cursor.playingKey == request.key && state != RecitationState.IDLE) {
            toggle()
        } else {
            queue.clear()
            if (library.isInstalled(request.perekId)) {
                start(request)
            } else if (downloadIfMissing && library.track(request.perekId) != null) {
                downloads.install(request) { installed ->
                    if (installed != null) {
                        start(installed)
                    } else {
                        listener?.onRecitationChanged()
                        listener?.onRecitationFailed(RecitationFailure.DOWNLOAD)
                    }
                }
                listener?.onRecitationChanged()
            }
        }
    }

    /**
     * Plays an ordered division-unit queue under one playback key. Segments
     * whose audio is not installed are skipped by the same bounds-safe rule
     * as the planner; completion of each installed perek starts the next
     * without dropping audio focus or the continuous-playback cursor.
     */
    fun playQueue(key: String, continuous: Boolean, requests: List<RecitationRequest>) {
        require(requests.all { it.key == key }) { "A recitation queue uses one playback key." }
        if (cursor.playingKey == key && state != RecitationState.IDLE) {
            toggle()
            return
        }
        val playable = requests.filter { library.isInstalled(it.perekId) }
        val first = queue.replace(continuous, playable) ?: return
        start(first, continuous = continuous)
    }

    /** Pauses or resumes the loaded audio. */
    fun toggle() {
        when (state) {
            RecitationState.PLAYING -> setPlaying(false)
            RecitationState.PAUSED -> setPlaying(true)
            RecitationState.IDLE, RecitationState.LOADING -> Unit
        }
    }

    /**
     * Applies a changed speed or volume to the loaded audio. A verse-pause
     * change is baked into the clip, so the active request reloads at the
     * same source position instead of waiting for the next playback.
     */
    fun applySettings() {
        deck.applySettings()
        val request = active
        val track = request?.let { library.track(it.perekId) }
        val rebake = request != null && track != null && state != RecitationState.IDLE &&
            RecitationPlan.of(request, track, settings).pauseMs != bakedPauseMs
        if (rebake) {
            request.savedPlayback = resumePoint
            start(request, continuous = false, beginCursor = false)
        }
    }

    /** Leaving the reader or switching perek: drops playback, bookmark, download and focus. */
    fun reset(): Boolean {
        val hadDownload = downloads.perekId != null
        val hadSession = active != null || cursor.playingKey != null || cursor.bookmark != null ||
            deck.state != RecitationState.IDLE || focus.active || hadDownload
        downloads.cancel()
        queue.clear()
        queuePrefetch.clear()
        if (!hadSession) {
            return false
        }
        deck.halt()
        active = null
        cursor.reset()
        focus.release()
        listener?.onRecitationChanged()
        return true
    }

    /** Cancels a download the focused pasuk's play button started. */
    fun cancelFocusDownload() {
        if (downloads.cancelIfSinglePasuk()) {
            listener?.onRecitationChanged()
        }
    }

    /** Permanent teardown. */
    fun release() {
        listener = null
        reset()
        platform.player.release()
    }

    private fun start(
        request: RecitationRequest,
        continuous: Boolean = request.ranges == null,
        beginCursor: Boolean = true,
    ) {
        val track = library.track(request.perekId) ?: return
        // Claimed before the source loads and held across the gap between sources.
        deck.halt()
        if (beginCursor) {
            cursor.begin(request.key, continuous)
        }
        active = request
        if (request.savedPlayback?.playing == false) {
            focus.release()
        } else if (!focus.claim { setPlaying(false) }) {
            fail(RecitationFailure.DEVICE)
            return
        }
        deck.state = RecitationState.LOADING
        listener?.onRecitationChanged()
        val plan = RecitationPlan.of(request, track, settings)
        bakedPauseMs = plan.pauseMs
        val prefetchedFile = queuePrefetch.take(request)
        val current = deck.generation
        platform.background.execute {
            val file = prefetchedFile?.takeIf { it.isFile }
                ?: runCatching { plan.prepare(library, platform.clipper) }.getOrNull()
            platform.main.execute {
                if (current != deck.generation) return@execute
                if (file == null) {
                    fail(RecitationFailure.AUDIO)
                    return@execute
                }
                val timeline = plan.timeline()
                deck.open(
                    request.perekId,
                    file,
                    timeline,
                    RecitationDeckCallbacks(
                        onReady = {
                            val saved = request.savedPlayback
                            val seek = if (saved == null) {
                                cursor.pendingSeek(request.perekId, continuous, timeline)
                            } else {
                                timeline.restoredPosition(saved.sourceMs)
                            }
                            seek?.let(platform.player::seekTo)
                            if (saved?.playing == false) {
                                deck.showPaused(seek ?: 0.0)
                                listener?.onRecitationChanged()
                            } else setPlaying(true)
                            queuePrefetch.warm(queue.peek())
                        },
                        onEnd = advanceQueue,
                        onError = { fail(RecitationFailure.DEVICE) },
                    ),
                )
            }
        }
    }

    /** Applies one audible/paused transition while keeping audio-focus ownership consistent. */
    private fun setPlaying(playing: Boolean) {
        if (!playing) {
            if (state == RecitationState.PLAYING) {
                deck.pause()
                focus.idle()
                listener?.onRecitationChanged()
            }
            return
        }
        if (focus.claim { setPlaying(false) }) {
            deck.play()
            listener?.onRecitationChanged()
        } else if (state == RecitationState.LOADING) {
            fail(RecitationFailure.DEVICE)
        }
    }

    private fun fail(failure: RecitationFailure) {
        queue.clear()
        queuePrefetch.clear()
        deck.halt()
        active = null
        cursor.stop()
        focus.idle()
        listener?.onRecitationChanged()
        listener?.onRecitationFailed(failure)
    }
}
