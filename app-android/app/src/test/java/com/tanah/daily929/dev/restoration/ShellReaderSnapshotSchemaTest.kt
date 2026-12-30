package com.tanah.daily929.dev.restoration

import com.tanah.daily929.dev.navigation.ShellRoute
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

/** Reader-route snapshot schema compatibility and segmented intra-pasuk progression. */
class ShellReaderSnapshotSchemaTest {
    /** Legacy segmented reader payloads keep their original field positions. */
    @Test
    fun `schema v3 segmented search reader routes restore without progression`() {
        val restored = ShellStateSnapshot.deserialize("v3;transient,0,0,0;searchReader,9,3,,0,1")

        assertEquals(
            ShellRoute.PerekReader(
                ShellRoute.PerekReader.Kind.SEARCH,
                perekId = 9,
                pasukNumber = 3,
                segmentStart = 0,
                segmentEnd = 1,
            ),
            restored?.routes?.singleOrNull(),
        )
    }

    /** Search segment bounds keep their field positions when intra-pasuk progression is present. */
    @Test
    fun `segmented search reader routes round trip with intra pasuk progression`() {
        val route = ShellRoute.PerekReader(
            ShellRoute.PerekReader.Kind.SEARCH,
            perekId = 9,
            pasukNumber = 3,
            segmentStart = 0,
            segmentEnd = 1,
            pasukAnchorFractionMilli = 640,
        )

        val payload = ShellStateSnapshot.serialize(listOf(ShellRoute.Home, route))

        assertEquals("v5;transient,0,0,0;searchReader,9,3,,640,,0,1", payload)
        assertEquals(route, ShellStateSnapshot.deserialize(payload)?.routes?.singleOrNull())
    }

    /** Schema v4 reader payloads keep their intra-pasuk progression when restored. */
    @Test
    fun `schema v4 reader payloads restore intra pasuk progression`() {
        val restored = ShellStateSnapshot.deserialize("v4;transient,0,0,0;calendarReader,42,7,,517,")

        assertEquals(
            ShellRoute.PerekReader(
                ShellRoute.PerekReader.Kind.CALENDAR,
                perekId = 42,
                pasukNumber = 7,
                pasukAnchorFractionMilli = 517,
            ),
            restored?.routes?.singleOrNull(),
        )
    }

    /** Reader routes cannot model anchor shapes that the snapshot codec would have to discard atomically. */
    @Test
    fun `reader routes reject pasukless fractions and fractionless copies`() {
        assertThrows(IllegalArgumentException::class.java) {
            ShellRoute.PerekReader(
                ShellRoute.PerekReader.Kind.CALENDAR,
                perekId = 9,
                pasukAnchorFractionMilli = 640,
            )
        }
        assertThrows(IllegalArgumentException::class.java) {
            ShellRoute.PerekReader(
                ShellRoute.PerekReader.Kind.CALENDAR,
                perekId = 9,
                pasukNumber = 3,
                pasukAnchorCopyIndex = 1,
            )
        }
    }
}
