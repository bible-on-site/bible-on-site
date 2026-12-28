package com.tanah.daily929.dev.search

import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import java.util.concurrent.Executor
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

/** Queued-worker cancellation coverage — cancellation identity exists before the worker lane starts. */
internal class SearchControllerCancellationTest {
    @Test
    fun `closing before a queued search starts prevents its remote requests and publications`() {
        val queued = mutableListOf<Runnable>()
        val services = PipelineFakeServices()
        val controller = SearchController(
            worker = Executor { command -> queued += command },
            servicesFactory = { services },
            history = GlobalSearchHistory(InMemoryPreferenceStore()),
        )
        controller.filters.setKindEnabled(SearchKind.ARTICLES, true)

        controller.search("שלום")
        controller.cancelInFlight()
        queued.single().run()

        assertFalse(services.articleSearchStarted)
        assertNull(controller.latestPublication)
        assertFalse(controller.isLoading)
    }

    @Test
    fun `a superseded queued search never opens its remote requests`() {
        val queued = mutableListOf<Runnable>()
        val services = PipelineFakeServices()
        val controller = SearchController(
            worker = Executor { command -> queued += command },
            servicesFactory = { services },
            history = GlobalSearchHistory(InMemoryPreferenceStore()),
        )
        controller.filters.setKindEnabled(SearchKind.ARTICLES, true)

        controller.search("ישן")
        controller.search("חדש")
        queued.first().run()

        assertFalse(services.articleSearchStarted)
        assertNull(controller.latestPublication)
    }
}
