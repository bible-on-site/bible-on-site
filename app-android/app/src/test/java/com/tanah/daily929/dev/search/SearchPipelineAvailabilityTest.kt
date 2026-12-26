package com.tanah.daily929.dev.search

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Host coverage of the availability state machine and remote-kind merging:
 * offline degradation with exact copy, the commentary-pack download hint,
 * request-failure notes and scaled article scores.
 */
internal class SearchPipelineAvailabilityTest {
    /** Offline skips remote kinds with the exact availability copy while keeping local kinds. */
    @Test
    fun offlineDegradesRemoteKindsWithExactCopy() {
        val services = PipelineFakeServices().apply { online = false }
        val publications = runPipelineCollecting(
            "בית",
            services,
            kinds = setOf(SearchKind.SCREEN, SearchKind.ARTICLES, SearchKind.TANAHPEDIA),
        )
        val last = publications.last()
        assertTrue(last.availabilityMessage.contains("חיפוש תוכן מאמרים זמין רק עם חיבור רשת"))
        assertTrue(last.availabilityMessage.contains("חיפוש תנכפדיה זמין רק עם חיבור רשת"))
        assertTrue(last.results.any { it is ScreenSearchResult })
        assertFalse(services.articleSearchStarted)
        assertFalse(services.tanahpediaSearchStarted)
    }

    /** A missing pack skips commentary with the download hint and link affordance. */
    @Test
    fun missingPackYieldsDownloadHintAndLink() {
        val services = PipelineFakeServices().apply { packAvailable = false }
        val publications = runPipelineCollecting("שלום", services, kinds = setOf(SearchKind.PERUSH))
        val last = publications.last()
        assertEquals(SearchKindAvailability.COMMENTARY_DOWNLOAD_HINT, last.availabilityMessage)
        assertTrue(last.showPerushimDownloadLink)
    }

    /** Remote article failure degrades to the request-failure availability note. */
    @Test
    fun articleFailureDegradesToAvailabilityNote() {
        val services = PipelineFakeServices().apply {
            articleOutcome = RemoteSearchOutcome.Unavailable("חיפוש תוכן מאמרים דורש חיבור רשת תקין")
        }
        val publications = runPipelineCollecting("שלום", services, kinds = setOf(SearchKind.ARTICLES))
        assertTrue(publications.last().availabilityMessage.contains("חיפוש תוכן מאמרים דורש חיבור רשת תקין"))
    }

    /** Article hits merge with scaled scores and the reading-time badge. */
    @Test
    fun articleHitsMergeWithScaledScores() {
        val services = PipelineFakeServices().apply {
            articleOutcome = RemoteSearchOutcome.Hits(
                listOf(
                    ArticleSearchResult(
                        articleId = 5,
                        perekId = 1,
                        authorName = "רב אחד",
                        source = "בראשית א",
                        excerpt = "שלום עולם מאמר",
                        searchPhrase = "שלום",
                        readingTimeSeconds = 130,
                    ).apply {
                        title = "מאמר על שלום"
                        score = 72
                    },
                ),
            )
        }
        val publications = runPipelineCollecting("שלום", services, kinds = setOf(SearchKind.ARTICLES))
        val articles = publications.last().results.filterIsInstance<ArticleSearchResult>()
        assertEquals(1, articles.size)
        assertEquals(72, articles[0].score)
        assertEquals("זמן קריאה משוער: 3 דקות", articles[0].readingTimeBadge)
    }
}
