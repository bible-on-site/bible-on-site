package com.tanah.daily929.dev.shell

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.recitation.AndroidRecitationEnvironment
import com.tanah.daily929.dev.recitation.RecitationEngine
import com.tanah.daily929.dev.recitation.RecitationFailure
import com.tanah.daily929.dev.recitation.RecitationRequest
import com.tanah.daily929.dev.recitation.RecitationState
import com.tanah.daily929.dev.recitation.RecitationWord

/** Compose-observable playback owner shared by the division readers. */
internal class DivisionRecitationController(
    environment: AndroidRecitationEnvironment,
    private val settings: AppPreferences,
) : RecitationEngine.Listener {
    /** The single-perek engine this division surface owns. */
    val engine: RecitationEngine = environment.createEngine(settings)

    /** Incremented on every engine callback so Compose recomposes plain engine state. */
    var stateRevision by mutableIntStateOf(0)
        private set

    /** Snapshot projection of the engine state for direct Compose reads. */
    var engineState by mutableStateOf(RecitationState.IDLE)
        private set

    /** Snapshot projection of the key owning playback. */
    var activeKey by mutableStateOf<String?>(null)
        private set

    /** Incremented when the shared library finishes its installed-state verification. */
    var verificationRevision by mutableIntStateOf(0)
        private set

    /** Most recent playback failure awaiting user acknowledgment. */
    var failure by mutableStateOf<RecitationFailure?>(null)
        private set

    init {
        engine.listener = this
        environment.whenVerified { verificationRevision++ }
    }

    /** Starts or toggles the ordered queue of [requests]. */
    fun playQueue(key: String, continuous: Boolean, requests: List<RecitationRequest>) {
        if (requests.isNotEmpty()) {
            engine.playQueue(key, continuous, requests)
        } else if (active(key)) {
            engine.toggle()
        }
    }

    /** Whether [key] owns the player in any non-idle state. */
    fun active(key: String): Boolean = activeKey == key && engineState != RecitationState.IDLE

    /** Applies live recitation preference changes to this surface's engine. */
    fun preferenceChanged() {
        if (settings.qriynotEnabled) {
            engine.applySettings()
        } else {
            reset()
        }
    }

    /** Drops playback without releasing the surface-owned engine. */
    fun reset() = engine.reset()

    /** Acknowledges the current failure message. */
    fun clearFailure() {
        failure = null
    }

    /** Permanent surface teardown. */
    fun release() = engine.release()

    override fun onRecitationChanged() {
        engineState = engine.state
        activeKey = engine.cursor.playingKey
        stateRevision++
    }

    override fun onRecitingWord(perekId: Int, word: RecitationWord?) {
        stateRevision++
    }

    override fun onRecitationFailed(failure: RecitationFailure) {
        this.failure = failure
    }
}
