package com.tanah.daily929.dev.startup

internal class ConnectivityTransitions(private val onRecovered: () -> Unit) {
    private var generation = 0

    fun start(hasInternet: Boolean, validated: Boolean): (Boolean, Boolean) -> Unit {
        val registration = ++generation
        var online = hasInternet && validated
        return observe@{ internet, isValidated ->
            if (registration != generation) return@observe
            val nowOnline = internet && isValidated
            val recovered = !online && nowOnline
            online = nowOnline
            if (recovered) onRecovered()
        }
    }

    fun stop() {
        generation++
    }
}
