package com.tanah.daily929.dev.reader.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Only intentional reading movement is remembered across viewport changes. */
class ReaderPasukAnchorTest {
    /** Layout probes cannot replace a scrolled or explicitly landed anchor. */
    @Test
    fun `layout probes leave the current reading anchor intact`() {
        val anchor = ReaderPasukAnchor()
        anchor.update(perekId = 11, pasukNum = 1, intentional = false)
        assertNull(anchor.forPerek(11))

        anchor.update(perekId = 11, pasukNum = 2, intentional = true)
        anchor.update(perekId = 11, pasukNum = 1, intentional = false)
        assertEquals(2, anchor.forPerek(11))
        assertNull(anchor.forPerek(12))

        anchor.update(perekId = 12, pasukNum = 3, intentional = true)
        assertEquals(3, anchor.forPerek(12))
        assertNull(anchor.forPerek(11))
    }
}
