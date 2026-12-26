package com.tanah.daily929.dev.reader.ui

internal class PasukLandingRequest {
    var target: Int? = null

    fun positionToSave(anchor: Int, change: ReaderAnchorChange, durableAnchor: Int? = null): Int? = when (change) {
        ReaderAnchorChange.MOVEMENT, ReaderAnchorChange.LANDING -> {
            target = null
            anchor
        }
        ReaderAnchorChange.LAYOUT -> (durableAnchor ?: anchor).takeIf { target == null }
        ReaderAnchorChange.MEASUREMENT -> null
    }

    fun takeIfReady(ready: Boolean): Int? =
        if (ready) target.also { target = null } else null
}
