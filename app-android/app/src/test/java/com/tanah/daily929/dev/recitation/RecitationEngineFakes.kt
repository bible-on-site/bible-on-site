package com.tanah.daily929.dev.recitation

import java.io.File
import java.util.concurrent.Executor

/** A player that records what the engine asked of it. */
internal class FakePlayer : RecitationPlayer {
    override var positionMs = 0.0
    var opened: File? = null
    var playing = false
    var rate = 0f
    var seeked: Double? = null
    var onReady: () -> Unit = {}
    var onEnd: () -> Unit = {}

    var opens = 0

    override fun open(file: File, onReady: () -> Unit, onEnd: () -> Unit, onError: () -> Unit) {
        opens++
        opened = file
        this.onReady = onReady
        this.onEnd = onEnd
    }

    override fun play(speed: Float) {
        playing = true
        rate = speed
    }

    override fun pause() {
        playing = false
    }

    override fun seekTo(positionMs: Double) {
        seeked = positionMs
    }

    override fun setSpeed(speed: Float) {
        rate = speed
    }

    override fun setVolume(volume: Float) = Unit

    override fun stop() {
        playing = false
    }

    override fun release() = Unit
}

/** Focus that can be refused or lost. */
internal class FakeFocus : RecitationFocus {
    var granted = true
    var abandoned = 0
    var lose: () -> Unit = {}

    override fun claim(onLost: () -> Unit): Boolean {
        lose = onLost
        return granted
    }

    override fun abandon() {
        abandoned++
    }
}

/** A queue standing in for a lane; [drain] runs what was posted. */
internal class FakeLane : Executor, RecitationScheduler {
    private val queue = ArrayDeque<Runnable>()
    val delayed = mutableListOf<Runnable>()

    override fun execute(command: Runnable) {
        queue.addLast(command)
    }

    override fun postDelayed(task: Runnable, delayMs: Long) {
        delayed += task
    }

    override fun cancel(task: Runnable) {
        delayed.remove(task)
    }

    fun drain() {
        while (queue.isNotEmpty()) queue.removeFirst().run()
    }
}

/** Mutable preferences. */
internal class FakeSettings : RecitationSettings {
    override var recitationSpeed = 1.0
    override var recitationVolume = 1.0
    override var recitationVersePauseMs = -1
}

/** Records the engine's reports. */
internal class RecordingListener : RecitationEngine.Listener {
    val failures = mutableListOf<RecitationFailure>()
    var word: RecitationWord? = null
    var changes = 0
        private set

    override fun onRecitationChanged() {
        changes++
    }

    override fun onRecitingWord(perekId: Int, word: RecitationWord?) {
        this.word = word
    }

    override fun onRecitationFailed(failure: RecitationFailure) {
        failures += failure
    }
}
