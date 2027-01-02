package com.tanah.daily929.dev.articles.ui

import android.content.Context
import android.graphics.Matrix
import android.graphics.SurfaceTexture
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.view.Surface
import android.view.TextureView
import android.widget.MediaController
import androidx.core.net.toUri
import com.tanah.daily929.dev.articles.ArticleMediaType
import java.io.IOException

/** Media identity, speech routing, initial volume and focus ownership of one article playback surface. */
internal data class ArticleTexturePlaybackSpec(
    val mediaType: ArticleMediaType,
    val audioAttributes: AudioAttributes,
    val initialVolume: Float,
    val claimAudioFocus: () -> Boolean,
    val abandonAudioFocus: () -> Unit,
)

/**
 * The tap-created playback machinery behind one deferred article media surface.
 * `TextureView` participates in the article scroll surface's ordinary view
 * composition, unlike `VideoView`'s separate `SurfaceView` layer.
 */
internal class ArticleTexturePlayer(
    context: Context,
    mediaUrl: String,
    private val playback: ArticleTexturePlaybackSpec,
) {
    /** The view rendering video frames and owning the media-controller anchor. */
    val view = TextureView(context)

    /** Native playback controls anchored to [view]. */
    val controller = MediaController(context)

    private val playbackUri = android.net.Uri.encode(mediaUrl, URL_RESERVED_AND_PERCENT).toUri()
    private val control = Control()
    private val mediaType = playback.mediaType
    private var mediaPlayer: MediaPlayer? = null
    private var playerSurface: Surface? = null
    private var volume = playback.initialVolume.coerceIn(0f, 1f)
    private var prepared = false
    private var startWhenReady = false
    private var bufferPercentage = 0
    private var videoWidth = 0
    private var videoHeight = 0

    init {
        view.surfaceTextureListener = object : TextureView.SurfaceTextureListener {
            override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
                releaseSurface()
                val surface = Surface(texture)
                playerSurface = surface
                mediaPlayer?.setSurface(surface)
                updateTextureMatrix()
                startIfReady()
            }

            override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) {
                updateTextureMatrix()
            }

            override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
                mediaPlayer?.setSurface(null)
                releaseSurface()
                return true
            }

            override fun onSurfaceTextureUpdated(texture: SurfaceTexture) = Unit
        }
        view.isClickable = true
        view.setOnClickListener { controller.show() }
        controller.setMediaPlayer(control)
        controller.setAnchorView(view)
    }

    /**
     * Creates and prepares the platform player. A synchronous source failure
     * leaves the deferred affordance in place so the tap can be retried.
     */
    fun begin(): Boolean {
        if (mediaPlayer != null) return true
        val player = MediaPlayer()
        mediaPlayer = player
        player.setAudioAttributes(playback.audioAttributes)
        player.setOnPreparedListener { preparedPlayer ->
            prepared = true
            preparedPlayer.setVolume(volume, volume)
            startWhenReady = true
            startIfReady()
            view.post { controller.show() }
        }
        player.setOnVideoSizeChangedListener { _, width, height ->
            videoWidth = width
            videoHeight = height
            updateTextureMatrix()
        }
        player.setOnBufferingUpdateListener { _, percent -> bufferPercentage = percent }
        player.setOnCompletionListener { playback.abandonAudioFocus() }
        player.setOnErrorListener { _, _, _ ->
            prepared = false
            startWhenReady = false
            playback.abandonAudioFocus()
            true
        }
        return try {
            player.setDataSource(view.context, playbackUri)
            player.prepareAsync()
            true
        } catch (_: IOException) {
            discardFailedBeginning(player)
            false
        } catch (_: IllegalArgumentException) {
            discardFailedBeginning(player)
            false
        } catch (_: SecurityException) {
            discardFailedBeginning(player)
            false
        } catch (_: IllegalStateException) {
            discardFailedBeginning(player)
            false
        }
    }

    /** Pauses playback and releases transient focus for a user or focus-loss pause. */
    fun pause() {
        readyPlayer()?.let { player ->
            if (player.isPlaying) player.pause()
        }
        playback.abandonAudioFocus()
    }

    /** Applies the lessons channel before or after the platform player is prepared. */
    fun updateVolume(value: Float) {
        volume = value.coerceIn(0f, 1f)
        mediaPlayer?.setVolume(volume, volume)
    }

    /** Stops playback and releases every player/surface object owned by this controller. */
    fun release() {
        controller.hide()
        val player = mediaPlayer
        mediaPlayer = null
        prepared = false
        startWhenReady = false
        player?.setSurface(null)
        player?.release()
        releaseSurface()
    }

    private fun discardFailedBeginning(player: MediaPlayer) {
        if (mediaPlayer === player) mediaPlayer = null
        player.release()
        prepared = false
        startWhenReady = false
    }

    private fun startIfReady() {
        val player = mediaPlayer ?: return
        val surfaceReady = mediaType == ArticleMediaType.AUDIO || playerSurface != null
        if (!startWhenReady || !prepared || !surfaceReady) return
        startWhenReady = false
        if (playback.claimAudioFocus()) player.start()
    }

    private fun readyPlayer(): MediaPlayer? = mediaPlayer?.takeIf { prepared }

    private fun releaseSurface() {
        playerSurface?.release()
        playerSurface = null
    }

    /** Preserves the video aspect ratio inside the reference app's fixed-height surface. */
    private fun updateTextureMatrix() {
        if (mediaType != ArticleMediaType.VIDEO || videoWidth <= 0 || videoHeight <= 0) return
        val width = view.width
        val height = view.height
        if (width <= 0 || height <= 0) return
        val viewRatio = width.toFloat() / height.toFloat()
        val videoRatio = videoWidth.toFloat() / videoHeight.toFloat()
        val matrix = Matrix()
        if (videoRatio > viewRatio) {
            matrix.setScale(1f, viewRatio / videoRatio, width / 2f, height / 2f)
        } else {
            matrix.setScale(videoRatio / viewRatio, 1f, width / 2f, height / 2f)
        }
        view.setTransform(matrix)
    }

    /** MediaController state queries, separated from the playback actions they report on. */
    private abstract class ControlQueries(
        private val owner: ArticleTexturePlayer,
    ) : MediaController.MediaPlayerControl {
        override fun getDuration(): Int = owner.readyPlayer()?.duration ?: 0

        override fun getCurrentPosition(): Int = owner.readyPlayer()?.currentPosition ?: 0

        override fun isPlaying(): Boolean = owner.readyPlayer()?.isPlaying == true

        override fun getBufferPercentage(): Int = owner.bufferPercentage

        override fun canPause(): Boolean = owner.prepared

        override fun canSeekBackward(): Boolean = owner.prepared

        override fun canSeekForward(): Boolean = owner.prepared

        override fun getAudioSessionId(): Int = owner.mediaPlayer?.audioSessionId ?: 0
    }

    /** MediaController playback actions whose state queries stay inert before preparation. */
    private inner class Control : ControlQueries(this@ArticleTexturePlayer) {
        override fun start() {
            val player = readyPlayer() ?: return
            if (playback.claimAudioFocus()) player.start()
        }

        override fun pause() = this@ArticleTexturePlayer.pause()

        override fun seekTo(position: Int) {
            readyPlayer()?.seekTo(position)
        }
    }

    private companion object {
        const val URL_RESERVED_AND_PERCENT = ":/?#[]@!$&'()*+,;=%"
    }
}
