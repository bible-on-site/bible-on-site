package com.tanah.daily929.dev.startup

internal class ReconnectRefreshGate {
    private var running = false
    private var recoveredWhileRunning = false

    fun begin(reconnect: Boolean): Boolean {
        if (running) {
            recoveredWhileRunning = recoveredWhileRunning || reconnect
            return false
        }
        running = true
        return true
    }

    fun finish(): Boolean {
        running = false
        return recoveredWhileRunning.also { recoveredWhileRunning = false }
    }
}
