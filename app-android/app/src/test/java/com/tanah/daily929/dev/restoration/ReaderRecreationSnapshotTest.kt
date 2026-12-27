package com.tanah.daily929.dev.restoration

import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.shell.ReaderInteractionRestore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Reader recreation payloads — backward compatibility, article ownership, and atomic validation. */
class ReaderRecreationSnapshotTest {
    /** Current schema field order remains explicit so persisted recreation payloads stay auditable. */
    @Test
    fun `current recreation payload shapes pin field order`() {
        val reader = ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = 42, pasukNumber = 7)
        val interaction = ReaderInteractionRestore(
            true, "רש\"י; רמב\"ן", 125, 7, listOf(3, 1), selectedPasukNums = listOf(7, 2, 11),
        )

        assertEquals(
            "v4;transient,0,0,1;calendarReader,42,7,,,",
            ShellStateSnapshot.serialize(listOf(ShellRoute.Home, reader), readerArticlesOpen = true),
        )
        assertEquals("readerv2;1;125;7;3,1;7,2,11;רש\"י; רמב\"ן", interaction.serialize())
    }

    /** Schema v1 companion payloads remain readable and simply carry no logical text selection. */
    @Test
    fun `legacy reader interaction restores without selection`() {
        val query = "רש\"י; רמב\"ן"
        val legacy = "readerv1;1;125;7;3,1;$query"

        assertEquals(
            ReaderInteractionRestore(true, query, 125, 7, listOf(3, 1)),
            ReaderInteractionRestore.deserialize(legacy),
        )
    }

    /** Schema v2 navigation payloads remain readable and restore with reader articles closed. */
    @Test
    fun `legacy navigation snapshot restores with reader articles closed`() {
        val restored = ShellStateSnapshot.deserialize("v2;transient,1,0;calendarReader,42,7,")

        assertEquals(
            ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = 42, pasukNumber = 7),
            restored?.routes?.singleOrNull(),
        )
        assertEquals(true, restored?.indexPickerVisible)
        assertEquals(false, restored?.readerArticlesOpen)
    }

    /** Schema v3 reader payloads remain readable and simply carry no intra-pasuk progression. */
    @Test
    fun `schema v3 reader payloads restore without intra pasuk progression`() {
        val restored = ShellStateSnapshot.deserialize("v3;transient,1,0,1;calendarReader,42,7,")

        assertEquals(
            ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = 42, pasukNumber = 7),
            restored?.routes?.singleOrNull(),
        )
        assertEquals(true, restored?.readerArticlesOpen)
    }

    /** The current schema carries the durable reading position inside a pasuk atomically with its route. */
    @Test
    fun `intra pasuk progression round trips with the reader route`() {
        val reader = ShellRoute.PerekReader(
            ShellRoute.PerekReader.Kind.CALENDAR,
            perekId = 42,
            pasukNumber = 7,
            pasukAnchorFractionMilli = 517,
        )

        val payload = ShellStateSnapshot.serialize(listOf(ShellRoute.Home, reader))
        val restored = ShellStateSnapshot.deserialize(payload)

        assertEquals("v4;transient,0,0,0;calendarReader,42,7,,517,", payload)
        assertEquals(reader, restored?.routes?.singleOrNull())
    }

    /** Malformed, out-of-range, or pasuk-less progression invalidates the whole navigation snapshot. */
    @Test
    fun `corrupt intra pasuk progression discards the whole navigation snapshot`() {
        assertNull(ShellStateSnapshot.deserialize("v4;transient,0,0,0;calendarReader,42,7,,broken,"))
        assertNull(ShellStateSnapshot.deserialize("v4;transient,0,0,0;calendarReader,42,7,,-1,"))
        assertNull(ShellStateSnapshot.deserialize("v4;transient,0,0,0;calendarReader,42,7,,1000,"))
        assertNull(ShellStateSnapshot.deserialize("v4;transient,0,0,0;calendarReader,42,,,517,"))
        assertNull(ShellStateSnapshot.deserialize("v4;transient,0,0,0;homeSearch;calendarReader,42,7,,broken,"))
        assertNull(ShellStateSnapshot.deserialize("v4;transient,0,0,0;calendarReader,42,7,"))
    }

    /** Copy identity round trips only when it belongs to a measured intra-pasuk progression. */
    @Test
    fun `shnayim mikra copy identity round trips and corrupt copies discard atomically`() {
        val reader = ShellRoute.PerekReader(
            ShellRoute.PerekReader.Kind.CALENDAR,
            perekId = 42,
            pasukNumber = 7,
            pasukAnchorFractionMilli = 517,
            pasukAnchorCopyIndex = 1,
        )

        val payload = ShellStateSnapshot.serialize(listOf(ShellRoute.Home, reader))

        assertEquals("v4;transient,0,0,0;calendarReader,42,7,,517,1", payload)
        assertEquals(reader, ShellStateSnapshot.deserialize(payload)?.routes?.singleOrNull())
        assertNull(ShellStateSnapshot.deserialize("v4;transient,0,0,0;calendarReader,42,7,,517,-1"))
        assertNull(ShellStateSnapshot.deserialize("v4;transient,0,0,0;calendarReader,42,7,,517,broken"))
        assertNull(ShellStateSnapshot.deserialize("v4;transient,0,0,0;calendarReader,42,7,,,1"))
    }

    /** Reader article mode restores beneath an article detail exactly where the user already was. */
    @Test
    fun `reader articles restore beneath detail without adding routes`() {
        val reader = ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = 42, pasukNumber = 7)
        val detail = ShellRoute.ArticleDetail(articleId = 9, perekId = 42)
        val stack = listOf(ShellRoute.Home, reader, detail)

        val restored = ShellStateSnapshot.deserialize(
            ShellStateSnapshot.serialize(stack, readerArticlesOpen = true),
        )

        assertEquals(listOf(reader, detail), restored?.routes)
        assertEquals(true, restored?.readerArticlesOpen)
    }

    /** The new article-state bits are schema-checked and must have an owning reader in the same stack. */
    @Test
    fun `reader article state corruption discards the whole navigation snapshot`() {
        assertNull(ShellStateSnapshot.deserialize("v3;transient,0,0,1"))
        assertNull(ShellStateSnapshot.deserialize("v3;transient,0,0,x;calendarReader,42,7,"))
        assertNull(ShellStateSnapshot.deserialize("v3;transient,0,0;calendarReader,42,7,"))
        assertNull(ShellStateSnapshot.deserialize("v2;transient,0,0,1;calendarReader,42,7,"))
    }

    /** Corrupt payloads discard rather than partially applying. */
    @Test
    fun `corrupt payloads discard rather than partially applying`() {
        assertNull(ShellStateSnapshot.deserialize("v2;transient,1,0;calendarReader,42,broken,"))
        assertNull(ShellStateSnapshot.deserialize("v2;transient,0,0;nonexistent-route"))
        assertNull(ShellStateSnapshot.deserialize("v2;transient,x,0"))
        assertNull(ShellStateSnapshot.deserialize("v2;transient,1,1"))
        assertNull(ShellStateSnapshot.deserialize("v03;transient,0,0,0"))
        assertNull(ShellStateSnapshot.deserialize(null))
        assertNull(ShellStateSnapshot.deserialize("garbage"))
    }
}
