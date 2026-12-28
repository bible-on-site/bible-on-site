package com.tanah.daily929.dev.search.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

internal class SearchResultWindowTest {
    @Test
    fun `grows in configured page sizes and stops at the global cap`() {
        var window = SearchResultWindow.start(15)
        assertEquals(15, window.size)
        for (expected in listOf(30, 45, 50)) {
            assertTrue(window.hasMore(100))
            window = window.grow(100)
            assertEquals(expected, window.size)
        }
        assertFalse(window.hasMore(100))
        assertSame(window, window.grow(100))
    }

    @Test
    fun `does not grow on empty or exhausted results but accepts progressive additions`() {
        val window = SearchResultWindow.start(10)
        assertFalse(window.hasMore(0))
        assertSame(window, window.grow(0))
        assertFalse(window.hasMore(10))
        assertEquals(20, window.grow(11).size)
        assertFalse(window.grow(11).hasMore(11))
    }

    @Test
    fun `clamps invalid settings when opening a fresh window`() {
        assertEquals(1, SearchResultWindow.start(0).size)
        assertEquals(50, SearchResultWindow.start(100).size)
    }
}
