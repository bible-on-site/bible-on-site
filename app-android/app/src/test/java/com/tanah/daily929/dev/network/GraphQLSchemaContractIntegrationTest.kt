package com.tanah.daily929.dev.network

import com.tanah.daily929.dev.moadim.MoadimGraphQL
import com.tanah.daily929.dev.tanahpedia.TanahpediaGraphQL
import java.net.URI
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test

/**
 * data-contracts AC-1: every GraphQL document the Android app issues executes
 * successfully against the live local API (`cargo make run-api-test` with a
 * populated `tanah_test`). A document that drifted from the server schema is
 * rejected by GraphQL validation before execution, so strict success here is
 * exact schema-match evidence. Skipped when no local API is running.
 */
class GraphQLSchemaContractIntegrationTest {
    private val service = ReaderGraphQLService(
        GraphQLOperationClient(URI.create("http://127.0.0.1:3003/"), JavaNetApiTransport()),
    )

    /**
     * Skips the whole class unless the local API answers the cheapest probe.
     * CI exports ANDROID_LIVE_API_INTEGRATION_REQUIRED=true so a missing or
     * unhealthy API fails the lane instead of passing it through the skip —
     * the wiring exists to catch schema drift, which a silent skip never can.
     */
    @Before
    fun assumeLiveLocalApi() {
        val reachable = try {
            service.getStarterRevision()
            true
        } catch (error: Exception) {
            error is GraphQLOperationException
        }
        val message = "no live local API at 127.0.0.1:3003 — start one with cargo make run-api-test"
        if (System.getenv("ANDROID_LIVE_API_INTEGRATION_REQUIRED") == "true") {
            assertTrue(message, reachable)
        } else {
            assumeTrue(message, reachable)
        }
    }

    /** The startup operations execute against the live schema and deliver their snapshot shapes. */
    @Test
    fun startupOperationsMatchTheLiveSchema() {
        assertNotNull("starter revision probe", service.getStarterRevision())
        val snapshot = service.getStarter()
        assertTrue("starter snapshot carries no revision", !snapshot.revision.isNullOrBlank())
    }

    /** The per-perek article freshness document executes against the live schema. */
    @Test
    fun articlesByPerekIdMatchesTheLiveSchema() {
        service.getArticlesByPerekId(FIRST_PEREK_ID)
    }

    /** The full article-detail document executes against the live schema for a seeded article. */
    @Test
    fun articleByIdMatchesTheLiveSchema() {
        val articleId = service.getArticlesByPerekId(FIRST_PEREK_ID).firstOrNull()?.id
            ?: service.getStarter().articles.firstOrNull()?.id
        assertNotNull("the test database seeds no article to read", articleId)
        service.getArticleById(checkNotNull(articleId))
    }

    /** The dedication resolution document executes against the live schema. */
    @Test
    fun dedicationsMatchTheLiveSchema() {
        service.getDedications(DedicationContextInput(perekIds = listOf(FIRST_PEREK_ID)))
    }

    /** Both remote search documents execute against the live schema. */
    @Test
    fun searchOperationsMatchTheLiveSchema() {
        service.searchArticles("בראשית", SEARCH_LIMIT)
        service.searchTanahpediaEntries(PEDIA_SEARCH_PHRASE, SEARCH_LIMIT)
    }

    /** The moadim catalogue and detail documents execute against the live schema. */
    @Test
    fun moadimOperationsMatchTheLiveSchema() {
        val moadim = MoadimGraphQL(service)
        val catalogue = moadim.getMoadim()
        val slug = catalogue.moadim.firstOrNull()?.slug
        assertNotNull("the test database seeds no moed", slug)
        moadim.getMoed(checkNotNull(slug))
    }

    /** Every Tanahpedia document executes against the live schema, threading seeded entities. */
    @Test
    fun tanahpediaOperationsMatchTheLiveSchema() {
        val pedia = TanahpediaGraphQL(service)
        val counts = pedia.categoryCounts()
        pedia.todayEntities(HEBREW_MONTH_TISHREI, 1)
        pedia.placeGeometries(null)
        pedia.synonymTargets(PEDIA_SEARCH_PHRASE)
        pedia.search(PEDIA_SEARCH_PHRASE, SEARCH_LIMIT, null)

        val entityType = counts.firstOrNull()?.category
        assertNotNull("the test database seeds no tanahpedia category", entityType)
        pedia.categoryHomepage(checkNotNull(entityType))
        val entities = pedia.entities(entityType, null, SEARCH_LIMIT, 0)

        val recent = pedia.recentEntries()
        val slug = recent.firstOrNull()?.uniqueName
            ?: entities.firstOrNull()?.linkedEntries?.firstOrNull()?.uniqueName
        assertNotNull("the test database seeds no tanahpedia entry", slug)
        pedia.entry(checkNotNull(slug))

        val entityId = entities.firstOrNull()?.entityId
        assertNotNull("the test database seeds no tanahpedia entity", entityId)
        pedia.personFamily(checkNotNull(entityId))
    }

    private companion object {
        private const val FIRST_PEREK_ID = 1
        private const val SEARCH_LIMIT = 5
        private const val PEDIA_SEARCH_PHRASE = "אברהם"
        private const val HEBREW_MONTH_TISHREI = 1
    }
}
