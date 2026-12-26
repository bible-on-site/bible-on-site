package com.tanah.daily929.dev.search

import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import java.util.concurrent.Executor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.fail
import org.junit.Test

/** Worker-boundary failure coverage — pipeline exceptions surface copy and never escape as process faults. */
internal class SearchControllerFailureTest {
    @Test
    fun `pipeline failure surfaces the exact error copy without escaping the worker boundary`() {
        val services = PipelineFakeServices().apply {
            beforeRemoteComplete = { throw IllegalStateException("synthetic pipeline failure") }
        }
        val controller = SearchController(
            worker = Executor { command -> command.run() },
            servicesFactory = { services },
            history = GlobalSearchHistory(InMemoryPreferenceStore()),
        )
        controller.filters.setKindEnabled(SearchKind.ARTICLES, true)

        try {
            controller.search("שלום")
        } catch (ex: Exception) {
            fail("the worker failure boundary rethrew: ${ex.message}")
        }

        assertEquals(SearchPipelineCore.ERROR_MESSAGE, controller.errorMessage)
        assertFalse(controller.isLoading)
    }
}
