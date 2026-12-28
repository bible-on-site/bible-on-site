package com.tanah.daily929.dev.search

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/** Execution-edge coverage of the pipeline: prerequisites, cancellation identity and provider budgets. */
internal class SearchPipelineExecutionTest {
    /** Missing prerequisites skip without losing intent, publish exact copy, and never start remote work. */
    @Test
    fun missingPrerequisitesPublishExactAvailabilityCopy() {
        val services = PipelineFakeServices().apply {
            online = false
            packAvailable = false
        }

        val publications = runPipelineCollecting(
            "שלום",
            services,
            kinds = setOf(SearchKind.PERUSH, SearchKind.ARTICLES, SearchKind.TANAHPEDIA),
        )

        val finalPublication = publications.last()
        assertEquals(
            listOf(
                "לחיפוש בפירושים, הורידו את הפירושים בהגדרות",
                "חיפוש תוכן מאמרים זמין רק עם חיבור רשת",
                "חיפוש תנכפדיה זמין רק עם חיבור רשת",
            ).joinToString("\n"),
            finalPublication.availabilityMessage,
        )
        assertTrue(finalPublication.showPerushimDownloadLink)
        assertFalse(services.articleSearchStarted)
        assertFalse(services.tanahpediaSearchStarted)
    }

    /** The live version-cancellation probe is the same object remote requests observe. */
    @Test
    fun remoteSearchesReceiveTheLiveCancellationProbe() {
        val services = PipelineFakeServices()
        var cancelled = false
        val cancellationProbe = { cancelled }

        SearchPipelineCore.run(
            input = pipelineInput(
                "שלום",
                kinds = setOf(SearchKind.ARTICLES, SearchKind.TANAHPEDIA),
            ),
            services = services,
            isCurrent = { true },
            isCancelled = cancellationProbe,
            publish = {},
        )

        assertSame(cancellationProbe, services.articleCancellationProbe)
        assertSame(cancellationProbe, services.tanahpediaCancellationProbe)
        cancelled = true
        assertTrue(services.articleCancellationProbe?.invoke() == true)
    }

    /** Provider hit budgets clamp before any local or remote executor sees them. */
    @Test
    fun hitBudgetClampsBeforeProviders() {
        val services = PipelineFakeServices()
        SearchPipelineCore.run(
            input = SearchInput(
                rawPhrase = "שלום",
                enabledKinds = setOf(SearchKind.ARTICLES, SearchKind.TANAHPEDIA),
                enabledSefarim = setOf(1),
                sort = SearchSort.RELEVANCE,
                limits = SearchResultLimits(500),
            ),
            services = services,
            isCurrent = { true },
            isCancelled = { false },
            publish = {},
        )

        assertEquals(50, services.articleLimit)
        assertEquals(50, services.tanahpediaLimit)
    }
}
