package com.tanah.daily929.dev.parasha

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Segment-aware containment of the shared reading-unit range contract. */
class ScriptureRangeTest {
    /** Explicit segment bounds include their edges and exclude the segments outside them. */
    @Test
    fun segmentBoundsIncludeTheirEdges() {
        val range = ScriptureRange(10, 2, 1, 12, 3, 2)

        assertFalse(range.containsCoordinate(10, 2, 0))
        assertTrue(range.containsCoordinate(10, 2, 1))
        assertTrue(range.containsCoordinate(11, 1, 0))
        assertTrue(range.containsCoordinate(12, 3, 2))
        assertFalse(range.containsCoordinate(12, 3, 3))
    }

    /** Missing segment bounds mean the whole boundary pasuk. */
    @Test
    fun missingSegmentBoundsIncludeWholeBoundaryPesukim() {
        val range = ScriptureRange(10, 2, null, 10, 3, null)

        assertTrue(range.containsCoordinate(10, 2, 0))
        assertTrue(range.containsCoordinate(10, 2, 7))
        assertTrue(range.containsCoordinate(10, 3, 0))
        assertTrue(range.containsCoordinate(10, 3, 7))
        assertFalse(range.containsCoordinate(10, 4, 0))
    }
}
