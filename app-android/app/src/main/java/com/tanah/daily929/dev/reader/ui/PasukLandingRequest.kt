package com.tanah.daily929.dev.reader.ui

import com.tanah.daily929.dev.reader.model.PasukViewportAnchor

/** One intentional reader landing target carried across payload and commentary settlement. */
sealed class ReaderLandingTarget {
    /** Pasuk anchor every target shares. */
    abstract val pasukNumber: Int

    /**
     * A scripture hit. Null progression is an explicit whole-pasuk landing;
     * measured fraction zero remains distinguishable from that marker-inclusive target.
     */
    data class Pasuk(
        override val pasukNumber: Int,
        val pasukAnchorFractionMilli: Int? = null,
        /** Zero-based שניים מקרא rendered copy of a measured progression anchor. */
        val pasukAnchorCopyIndex: Int? = null,
    ) : ReaderLandingTarget() {
        /** Canonical viewport position this scripture landing must reach. */
        val anchor: PasukViewportAnchor get() = PasukViewportAnchor(
            pasukNumber,
            pasukAnchorFractionMilli,
            pasukAnchorCopyIndex,
        )
    }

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

    fun positionToSave(
        anchor: PasukViewportAnchor,
        change: ReaderAnchorChange,
        durableAnchor: PasukViewportAnchor? = null,
    ): PasukViewportAnchor? = when (change) {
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
