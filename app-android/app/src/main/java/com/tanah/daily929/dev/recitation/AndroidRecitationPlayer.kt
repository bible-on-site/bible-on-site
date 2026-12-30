package com.tanah.daily929.dev.recitation

import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.PlaybackParams
import android.os.Build
import java.io.File
import java.io.IOException

private val SPEECH_ATTRIBUTES: AudioAttributes
    get() = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
        .build()

/** [RecitationPlayer] over the platform media player, one instance per open file. */
class AndroidRecitationPlayer : RecitationPlayer {
    private var player: MediaPlayer? = null

    override val positionMs: Double get() = player?.currentPosition?.toDouble() ?: 0.0

    override fun open(file: File, onReady: () -> Unit, onEnd: () -> Unit, onError: () -> Unit) {
        stop()
        val next = MediaPlayer()
        player = next
        next.setAudioAttributes(SPEECH_ATTRIBUTES)
        next.setOnPreparedListener { onReady() }
        next.setOnCompletionListener { onEnd() }
        next.setOnErrorListener { _, _, _ ->
            onError()
            true
        }
        try {
            next.setDataSource(file.path)
            next.prepareAsync()
        } catch (_: IOException) {
            onError()
        }
    }

    override fun play(speed: Float) {
        player?.start()
        setSpeed(speed)
    }

    override fun pause() {
        player?.pause()
    }

    override fun seekTo(positionMs: Double) {
        val current = player ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            current.seekTo(positionMs.toLong(), MediaPlayer.SEEK_CLOSEST)
        } else {
            current.seekTo(positionMs.toInt())
        }
    }

    override fun setSpeed(speed: Float) {
        player?.playbackParams = PlaybackParams().setSpeed(speed)
    }

    override fun setVolume(volume: Float) {
        player?.setVolume(volume, volume)
    }

    override fun stop() {
        player?.release()
        player = null
    }

    override fun release() = stop()
}
