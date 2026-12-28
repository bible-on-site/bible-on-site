package com.tanah.daily929.dev.search

import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

internal class SearchControllerResultWindowTest {
    @Test
    fun `collects a bounded ranked result window only when requested`() {
        val controller = resultWindowController()
        controller.search("שלום")
        val firstPage = checkNotNull(controller.latestPublication).results.map { it.title }

        controller.search("שלום", includeResultWindow = true)
        val pooled = checkNotNull(controller.latestPublication).results.map { it.title }

        assertEquals(5, firstPage.size)
        assertEquals(50, pooled.size)
        assertEquals(firstPage, pooled.take(firstPage.size))
        assertEquals(5, controller.resultsLimit)
    }

    @Test
    fun `replaces the result window for cancelled and empty searches`() {
        val controller = resultWindowController()
        controller.search("שלום", includeResultWindow = true)
        controller.cancelSearch()
        assertNull(controller.latestPublication)

        controller.search("צירוף שאינו קיים", includeResultWindow = true)
        assertTrue(checkNotNull(controller.latestPublication).results.isEmpty())
    }
}

private fun resultWindowController(): SearchController {
    val services = PipelineFakeServices().apply {
        authors = (1..60).map { SearchAuthorRow(it, "שלום $it", "", null) }
    }
    return SearchController(
        worker = { it.run() },
        servicesFactory = { services },
        history = GlobalSearchHistory(InMemoryPreferenceStore()),
    ).apply {
        resultsLimit = 5
        SearchKind.entries.forEach { filters.setKindEnabled(it, it == SearchKind.AUTHOR) }
    }
}
