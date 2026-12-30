package com.tanah.daily929.dev.reader.ui

import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Only intentional reading movement is remembered across viewport changes. */
class ReaderPasukAnchorTest {
    /** Layout probes cannot replace a scrolled or explicitly landed anchor. */
    @Test
    fun `layout probes leave the current reading anchor intact`() {
        val anchor = ReaderPasukAnchor()
        val top = PasukViewportAnchor(1, 0)
        val middle = PasukViewportAnchor(2, 517)
        val nextPerek = PasukViewportAnchor(3, 999)
        anchor.update(perekId = 11, position = top, intentional = false)
        assertNull(anchor.forPerek(11))

        anchor.update(perekId = 11, position = middle, intentional = true)
        anchor.update(perekId = 11, position = top, intentional = false)
        assertEquals(middle, anchor.forPerek(11))
        assertNull(anchor.forPerek(12))

        anchor.update(perekId = 12, position = nextPerek, intentional = true)
        assertEquals(nextPerek, anchor.forPerek(12))
        assertNull(anchor.forPerek(11))
    }

    /** An explicit whole-pasuk landing keeps its distinct start-of-pasuk meaning. */
    @Test
    fun `whole pasuk landings remain distinct from measured top-edge positions`() {
        val anchor = ReaderPasukAnchor()
        val explicit = PasukViewportAnchor(7, null)
        val measuredTop = PasukViewportAnchor(7, 0)

        anchor.update(perekId = 11, position = explicit, intentional = true)
        assertEquals(explicit, anchor.forPerek(11))
        anchor.update(perekId = 11, position = measuredTop, intentional = true)
        assertEquals(measuredTop, anchor.forPerek(11))
    }
}
