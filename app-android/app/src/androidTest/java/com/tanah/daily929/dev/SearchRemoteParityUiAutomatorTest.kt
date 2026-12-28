package com.tanah.daily929.dev

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.network.ApiHttpResponse
import com.tanah.daily929.dev.network.GraphQLJson
import com.tanah.daily929.dev.network.GraphQLOperationClient
import com.tanah.daily929.dev.network.ReaderGraphQLService
import com.tanah.daily929.dev.network.SearchArticlesOperation
import com.tanah.daily929.dev.search.ui.SearchAutomation
import java.net.URI
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Exercises progressive publication and full-body metrics through the real search surface. */
@RunWith(AndroidJUnit4::class)
class SearchRemoteParityUiAutomatorTest {
    private val harness = AdaptiveDeviceHarness(InstrumentationRegistry.getInstrumentation())
    private val device = harness.device

    /** AC-6: an in-flight article request cannot block scripture and the same list incorporates its response. */
    @Test
    fun localPasukShowsBeforeTheArticleResponseIsReleased() {
        val requestArrived = CountDownLatch(1)
        val releaseResponse = CountDownLatch(1)
        val fixture = {
            requestArrived.countDown()
            check(releaseResponse.await(ADAPTIVE_CONTENT_TIMEOUT_MS, TimeUnit.MILLISECONDS))
            ARTICLE_WITH_METRIC
        }
        try {
            harness.withSearchArticleApi(fixture) {
                harness.openParitySearch()
                device.submitParityQuery(SEARCH_PASUK_QUERY)
                assertTrue(
                    "Article search did not reach the API",
                    requestArrived.await(ADAPTIVE_CONTENT_TIMEOUT_MS, TimeUnit.MILLISECONDS),
                )
                device.awaitSearchNode(By.res(SearchAutomation.RESULT_TITLE).text(SEARCH_PASUK_TITLE))
                assertFalse(device.hasObject(By.res(SearchAutomation.RESULT_TITLE).text(FULL_BODY_ARTICLE)))
                releaseResponse.countDown()
                device.awaitSearchNode(By.res(SearchAutomation.RESULT_TITLE).text(FULL_BODY_ARTICLE))
                device.awaitSearchNode(By.res(SearchAutomation.RESULT_TITLE).text(SEARCH_PASUK_TITLE))
            }
        } finally {
            releaseResponse.countDown()
        }
    }

    /** AC-9: exactly one badge, attached to the article whose full body has a nonempty persisted metric. */
    @Test
    fun onlyTheArticleWithAFullBodyMetricShowsTheRoundedBadge() = harness.withSearchArticleApi(
        { "$ARTICLE_WITH_METRIC,$ARTICLES_WITHOUT_METRICS" },
    ) {
        harness.openParitySearch()
        device.submitParityQuery(SEARCH_PASUK_QUERY)
        device.awaitSearchNode(By.res(SearchAutomation.STATUS).textContains("תוצאות"))
        val metricTitle = device.settledSearchNode(By.res(SearchAutomation.RESULT_TITLE).text(FULL_BODY_ARTICLE))
        val badge = By.res(SearchAutomation.RESULT_BADGE)
        assertEquals(listOf("זמן קריאה משוער: 2 דקות"), device.findObjects(badge).map { it.text })
        assertTrue("Badge is not inside its article row", metricTitle.parent.hasObject(badge))
        for (name in listOf(UNMEASURED_ARTICLE, EMPTY_ARTICLE, SEARCH_PASUK_TITLE)) {
            val selector = By.res(SearchAutomation.RESULT_TITLE).text(name)
            val results = device.settledSearchNode(By.res(SearchAutomation.RESULTS))
            val title = checkNotNull(results.findObject(selector) ?: results.scrollUntil(
                Direction.DOWN,
                Until.findObject(selector),
            )) { "Missing result: $name" }
            assertFalse("Unexpected badge on $name", title.parent.hasObject(badge))
        }
    }
}

internal fun AdaptiveDeviceHarness.withSearchArticleApi(hits: () -> String = { "" }, block: () -> Unit) {
    assumeProductShellLane()
    MainActivity.articleServiceOverride = searchArticleApi(hits)
    try {
        block()
    } finally {
        MainActivity.articleServiceOverride = null
    }
}

private fun searchArticleApi(hits: () -> String) = ReaderGraphQLService(
    GraphQLOperationClient(URI("https://search-fixture.example/graphql"), transport = { request ->
        val operation = GraphQLJson.format.parseToJsonElement(request.body.decodeToString()).jsonObject
            .getValue("operationName").jsonPrimitive.content
        val body = if (operation == SearchArticlesOperation.OPERATION_NAME) {
            """{"data":{"searchArticles":{"hits":[${hits()}]}}}"""
        } else {
            """{"data":{}}"""
        }
        ApiHttpResponse(200, body.toByteArray())
    }),
)

private const val FULL_BODY_ARTICLE = "מאמר עם מדד"
private const val UNMEASURED_ARTICLE = "מאמר ללא מדד"
private const val EMPTY_ARTICLE = "מאמר עם גוף ריק"
private val ARTICLE_WITH_METRIC = """
    {"articleId":1,"name":"$FULL_BODY_ARTICLE","perekId":1,"excerpt":"תרומה","score":9.0,
    "readingMetric":{"wordCount":224,"estimatedSeconds":61,"wordsPerMinute":220,"calcVersion":2,"sourceHash":"full"}}
""".trimIndent()
private val ARTICLES_WITHOUT_METRICS = """
    {"articleId":2,"name":"$UNMEASURED_ARTICLE","perekId":1,"excerpt":"תרומה","score":8.0},
    {"articleId":3,"name":"$EMPTY_ARTICLE","perekId":1,"excerpt":"תרומה","score":7.0,
    "readingMetric":{"wordCount":0,"estimatedSeconds":0,"wordsPerMinute":220,"calcVersion":2,"sourceHash":"empty"}}
""".trimIndent()
