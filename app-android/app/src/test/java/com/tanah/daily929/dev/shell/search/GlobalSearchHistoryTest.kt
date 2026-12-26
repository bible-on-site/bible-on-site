package com.tanah.daily929.dev.shell.search

import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

internal class GlobalSearchHistoryTest {
    private val store = InMemoryPreferenceStore()
    private val history = GlobalSearchHistory(store)

    @Test
    fun `loads MAUI history and promotes the latest spelling of a repeated query`() {
        store.putString(KEY, """["בראשית","לוח שנה"]""")

        assertEquals(listOf("בְּרֵאשִׁית", "לוח שנה"), history.record(" בְּרֵאשִׁית "))
        assertEquals(listOf("בְּרֵאשִׁית", "לוח שנה"), GlobalSearchHistory(store).read())
    }

    @Test
    fun `bounds the saved list and trims long input`() {
        repeat(25) { history.record("חיפוש $it") }
        val longPhrase = "א".repeat(600)

        val recent = history.record(longPhrase)

        assertEquals(20, recent.size)
        assertEquals(512, recent.first().length)
        assertEquals("חיפוש 6", recent.last())
    }

    @Test
    fun `malformed history and blank queries do not create entries`() {
        store.putString(KEY, "not json")

        assertTrue(history.read().isEmpty())
        assertTrue(history.record(" \t ").isEmpty())
        assertEquals(listOf("calendar"), history.record("calendar"))
    }

    private companion object {
        const val KEY = "RecentSearches.v1"
    }
}
