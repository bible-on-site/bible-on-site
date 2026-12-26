package com.tanah.daily929.dev.reader.ui

internal class PasukLandingRequest {
    var target: Int? = null

    fun onScrollAnchor(userDriven: Boolean) {
        if (userDriven) {
            target = null
        }
    }

    fun takeIfReady(ready: Boolean): Int? =
        if (ready) target.also { target = null } else null
}
