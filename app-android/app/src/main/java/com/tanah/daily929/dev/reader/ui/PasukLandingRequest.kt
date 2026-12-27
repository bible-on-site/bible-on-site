package com.tanah.daily929.dev.reader.ui

/** One intentional reader landing target carried across payload and commentary settlement. */
sealed class ReaderLandingTarget {
    /** Pasuk anchor every target shares. */
    abstract val pasukNumber: Int

    /** A scripture hit — the first pasuk copy lands at the readable viewport top. */
    data class Pasuk(
        override val pasukNumber: Int,
    ) : ReaderLandingTarget()

    /** A commentary hit — exact note identity, targeting the pasuk copy that carries inline perushim. */
    data class Perush(
        override val pasukNumber: Int,
        /** Canonical perush identity of the hit. */
        val perushId: Int,
        /** Plain indexed body of the matched note row. */
        val noteText: String,
        /** Indexed note row inside the pasuk. */
        val noteIdx: Int,
        /** Phrase that produced the hit. */
        val searchPhrase: String,
    ) : ReaderLandingTarget()
}

/**
 * Ownership state of an intentional pasuk landing. Movement or a completed
 * landing publishes the anchor once; layout/measurement echoes never rewrite
 * reading progress while a target is pending.
 */
internal class PasukLandingRequest {
    var target: ReaderLandingTarget? = null

    fun positionToSave(anchor: Int, change: ReaderAnchorChange, durableAnchor: Int? = null): Int? = when (change) {
        ReaderAnchorChange.MOVEMENT, ReaderAnchorChange.LANDING -> {
            target = null
            anchor
        }
        ReaderAnchorChange.LAYOUT -> (durableAnchor ?: anchor).takeIf { target == null }
        ReaderAnchorChange.MEASUREMENT -> null
    }

    fun takeIfReady(ready: Boolean): ReaderLandingTarget? =
        if (ready) target.also { target = null } else null
}
