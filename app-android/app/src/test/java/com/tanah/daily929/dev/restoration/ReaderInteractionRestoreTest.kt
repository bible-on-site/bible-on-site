package com.tanah.daily929.dev.restoration

import com.tanah.daily929.dev.shell.ReaderInteractionRestore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Reader interaction recreation payloads across current and legacy schemas. */
class ReaderInteractionRestoreTest {
    /** Menu and search visibility plus the live search query round-trip without weakening atomic validation. */
    @Test
    fun `transient reader overlays round trip atomically`() {
        val search = ReaderInteractionRestore(
            sheetOpen = false,
            sheetQuery = "רש\"י; 100%",
            sheetScrollY = 25,
            focusedPasukNum = 7,
            checkedPerushim = listOf(3, 1),
            selectedPasukNums = listOf(7),
            searchOpen = true,
            searchQuery = "שמים; 100%",
        )
        val menu = search.copy(menuOpen = true, searchOpen = false, searchQuery = "")

        assertEquals(search, ReaderInteractionRestore.deserialize(search.serialize()))
        assertEquals(menu, ReaderInteractionRestore.deserialize(menu.serialize()))
        assertNull(ReaderInteractionRestore.deserialize(search.copy(menuOpen = true).serialize()))
        assertNull(ReaderInteractionRestore.deserialize(menu.copy(searchQuery = "שמים").serialize()))
        assertNull(ReaderInteractionRestore.deserialize("readerv3;0;0;;;;0;0;%2;"))
        assertNull(ReaderInteractionRestore.deserialize("readerv3;0;0;;;;0;0;%zz;"))
        assertNull(ReaderInteractionRestore.deserialize("readerv3;0;0;;;;0;0;100%;"))
        assertNull(ReaderInteractionRestore.deserialize(search.serialize().replace("%3B", ";")))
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
}
