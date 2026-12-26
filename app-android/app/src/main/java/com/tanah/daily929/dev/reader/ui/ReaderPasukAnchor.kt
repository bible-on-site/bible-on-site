package com.tanah.daily929.dev.reader.ui

/** The intentional reading position, independent of transient viewport measurements. */
internal class ReaderPasukAnchor {
    private var perekId = 0
    private var pasukNum: Int? = null

    /** Records an explicit landing or actual reader scroll, not layout-only measurements. */
    fun update(perekId: Int, pasukNum: Int, intentional: Boolean) {
        if (intentional) {
            this.perekId = perekId
            this.pasukNum = pasukNum
        }
    }

    /** Returns the anchor only for the perek that owns it. */
    fun forPerek(perekId: Int): Int? = pasukNum.takeIf { this.perekId == perekId }
}
