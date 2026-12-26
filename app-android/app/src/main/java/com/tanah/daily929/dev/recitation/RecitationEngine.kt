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
)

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

    /** Current player state. */
    val state: RecitationState get() = deck.state

    /** The perek whose sefer pack is downloading. */
    val downloadingPerekId: Int? get() = downloads.perekId

    /**
     * Plays [request], toggling pause when it is already the active one. With
     * [downloadIfMissing] an uninstalled recording is installed first.
     */
    fun play(request: RecitationRequest, downloadIfMissing: Boolean = false, focusStarted: Boolean = false) {
        request.resumeFromMs?.let { cursor.markResume(request.perekId, it) }
        if (cursor.playingKey == request.key && state != RecitationState.IDLE) {
            toggle()
        } else if (library.isInstalled(request.perekId)) {
            start(request)
        } else if (downloadIfMissing && library.track(request.perekId) != null) {
            downloads.install(request, focusStarted) { installed ->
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

    /** Pauses or resumes the loaded audio. */
    fun toggle() {
        when (state) {
            RecitationState.PLAYING -> pause()
            RecitationState.PAUSED -> resume()
            RecitationState.IDLE, RecitationState.LOADING -> Unit
        }
    }

    /** Pauses audible playback. */
    fun pause() {
        if (state == RecitationState.PLAYING) {
            deck.pause()
            focus.idle()
            listener?.onRecitationChanged()
        }
    }

    /** Applies a changed speed or volume to the loaded audio. */
    fun applySettings() = deck.applySettings()

    /** Leaving the reader or switching perek: drops playback, bookmark, download and focus. */
    fun reset() {
        downloads.cancel()
        deck.halt()
        cursor.reset()
        focus.release()
        listener?.onRecitationChanged()
    }

    /** Cancels a download that focusing a pasuk started. */
    fun cancelFocusDownload() {
        if (downloads.cancelIfFocusStarted()) {
            listener?.onRecitationChanged()
        }
    }

    /** Permanent teardown. */
    fun release() {
        listener = null
        reset()
        platform.player.release()
    }

    private fun start(request: RecitationRequest) {
        val track = library.track(request.perekId) ?: return
        // Claimed before the source loads and held across the gap between sources.
        deck.halt()
        cursor.begin(request.key, continuous = request.ranges == null)
        if (!focus.claim(::pause)) {
            fail(RecitationFailure.DEVICE)
            return
        }
        deck.state = RecitationState.LOADING
        listener?.onRecitationChanged()
        load(request, RecitationPlan.of(request, track, settings))
    }

    private fun load(request: RecitationRequest, plan: RecitationPlan) {
        val current = deck.generation
        platform.background.execute {
            val file = runCatching { plan.prepare(library, platform.clipper) }.getOrNull()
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
                    onReady = {
                        cursor.pendingSeek(request.perekId, request.ranges == null, timeline)
                            ?.let(platform.player::seekTo)
                        resume()
                    },
                    onEnd = {
                        deck.halt()
                        cursor.end()
                        focus.idle()
                        listener?.onRecitationChanged()
                    },
                    onError = { fail(RecitationFailure.DEVICE) },
                )
            }
        }
    }

    private fun resume() {
        if (focus.claim(::pause)) {
            deck.play()
            listener?.onRecitationChanged()
        } else if (state == RecitationState.LOADING) {
            fail(RecitationFailure.DEVICE)
        }
    }

    private fun fail(failure: RecitationFailure) {
        deck.halt()
        cursor.stop()
        focus.idle()
        listener?.onRecitationChanged()
        listener?.onRecitationFailed(failure)
    }
}
