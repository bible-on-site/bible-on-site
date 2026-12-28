package com.tanah.daily929.dev.search

import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import java.util.concurrent.Executor
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Controller-level prerequisite memory: only a kind skipped by the latest search can trigger its re-run. */
internal class SearchControllerAvailabilityTest {
    @Test
    fun `network regained after a skipped article search requires a re-run`() {
        val services = PipelineFakeServices().apply { online = false }
        val controller = controller(services)
        selectOnly(controller, SearchKind.ARTICLES)

        controller.search("שלום")
        assertEquals(setOf(SearchKind.ARTICLES), controller.skippedKinds())
        assertFalse(controller.hasRegainedAvailableKind())

        services.online = true
        assertTrue(controller.hasRegainedAvailableKind())

        controller.search("שלום")
        assertTrue(controller.skippedKinds().isEmpty())
        assertFalse(controller.hasRegainedAvailableKind())
    }

    @Test
    fun `commentary pack regained after a skipped perush search requires a re-run`() {
        val services = PipelineFakeServices().apply { packAvailable = false }
        val controller = controller(services)
        selectOnly(controller, SearchKind.PERUSH)

        controller.search("שלום")
        assertEquals(setOf(SearchKind.PERUSH), controller.skippedKinds())
        assertFalse(controller.hasRegainedAvailableKind())

        services.packAvailable = true
        assertTrue(controller.hasRegainedAvailableKind())

        controller.search("שלום")
        assertFalse(checkNotNull(controller.latestPublication).showPerushimDownloadLink)
        assertFalse(controller.hasRegainedAvailableKind())
        assertEquals(setOf(SearchKind.PERUSH), controller.filters.enabledKinds())
    }

    @Test
    fun `unskipped kinds do not trigger a re-run`() {
        val services = PipelineFakeServices()
        val controller = controller(services)
        selectOnly(controller, SearchKind.PASUK)

        controller.search("שלום")

        assertFalse(controller.hasRegainedAvailableKind())
    }

    private fun controller(services: PipelineFakeServices): SearchController {
        val controller = SearchController(
            worker = Executor { command -> command.run() },
            servicesFactory = { services },
            history = GlobalSearchHistory(InMemoryPreferenceStore()),
        )
        controller.networkProbe = { services.online }
        controller.commentaryPackProbe = { services.packAvailable }
        return controller
    }

    private fun selectOnly(controller: SearchController, kind: SearchKind) {
        for (candidate in SearchKind.entries) {
            controller.filters.setKindEnabled(candidate, candidate == kind)
        }
    }
}
