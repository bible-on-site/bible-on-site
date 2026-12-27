package com.tanah.daily929.dev.shell.search

import org.junit.Assert.assertEquals
import org.junit.Test

internal class ContentSearchMatchesTest {
    @Test
    fun `loading another page retains hits while a pack change clears them`() {
        val current = ContentSearchResult(listOf(GlobalSearchHit("אור", "", null)))
        assertEquals(current.copy(status = LOADING), current.loading(LOADING))
        assertEquals(ContentSearchResult(status = LOADING), current.loading(LOADING, resetHits = true))
    }

    @Test
    fun `loading with no retained hits replaces the previous status`() {
        val loading = ContentSearchResult(status = LOADING)
        assertEquals(loading, ContentSearchResult().loading(LOADING))
        assertEquals(loading, ContentSearchResult(status = PERUSH_DOWNLOAD_HINT).loading(LOADING))
    }

    private companion object {
        const val LOADING = "loading"
    }
}
