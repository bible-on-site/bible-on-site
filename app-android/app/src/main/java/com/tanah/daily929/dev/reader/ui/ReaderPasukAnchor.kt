package com.tanah.daily929.dev.reader.ui

import com.tanah.daily929.dev.reader.model.PasukViewportAnchor

/** The intentional reading position, independent of transient viewport measurements. */
internal class ReaderPasukAnchor {
    private var perekId = 0
    private var position: PasukViewportAnchor? = null

    /** Records an explicit landing or actual reader scroll, not layout-only measurements. */
    fun update(perekId: Int, position: PasukViewportAnchor, intentional: Boolean) {
        if (intentional) {
            this.perekId = perekId
            this.position = position
        }
    }

    /** Returns the anchor only for the perek that owns it. */
    fun forPerek(perekId: Int): PasukViewportAnchor? = position.takeIf { this.perekId == perekId }
}
