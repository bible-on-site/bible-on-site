package com.tanah.daily929.dev.calendar.pdf

import com.tanah.daily929.dev.calendar.learning.CalendarMonth
import com.tanah.daily929.dev.calendar.learning.CalendarSelection
import com.tanah.daily929.dev.calendar.learning.CalendarViewMode
import com.tanah.daily929.dev.network.ApiHttpRequest
import com.tanah.daily929.dev.network.ApiHttpResponse
import com.tanah.daily929.dev.network.ApiTransport
import java.io.IOException
import java.net.URI
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Verifies the manifest wire contract and the resolver's cache and failure boundaries. */
class CalendarPdfAssetResolverTest {
    /** Each view picks the corresponding manifest key from the captured selection. */
    @Test
    fun `prefers the published artifact for each selected view`() {
        val resolver = CalendarPdfAssetResolver(ApiTransport { json(MANIFEST) }, BASE)
        val month = CalendarMonth(5785, 12)
        mapOf(
            CalendarViewMode.MONTH to "month578512.pdf",
            CalendarViewMode.YEAR to "year%205785.pdf",
            CalendarViewMode.CYCLE to "cycle4.pdf",
        ).forEach { (view, file) ->
            val request = CalendarPdfRequest(CalendarSelection(view, month, 4))
            assertEquals("$BASE/objects/$file", request.resolve(resolver, "https://www.example.com"))
        }
    }

    /** Every resolution failure preserves the selected period in the website URL. */
    @Test
    fun `falls back to the website when the artifact is missing or the manifest fails`() {
        val request = CalendarPdfRequest(CalendarSelection(CalendarViewMode.CYCLE, CalendarMonth(5785, 12), 5))
        val missing = CalendarPdfAssetResolver(ApiTransport { json(MANIFEST) }, BASE)
        val failed = CalendarPdfAssetResolver(ApiTransport { throw IOException("offline") }, BASE)
        val unexpectedFailure = CalendarPdfAssetResolver(ApiTransport { error("transport failed") }, BASE)
        val website = "https://www.example.com"
        val expected = "$website/api/calendar-pdf?month=578512&view=cycle&cycle=5"
        assertEquals(expected, request.resolve(missing, "$website/"))
        assertEquals(expected, request.resolve(failed, website))
        assertEquals(expected, request.resolve(unexpectedFailure, website))
    }
    /** One lazy GET serves all three period kinds and absent keys. */
    @Test
    fun `fetches the manifest lazily and maps calendar period keys under the assets prefix`() {
        val requests = mutableListOf<ApiHttpRequest>()
        val resolver = CalendarPdfAssetResolver(
            transport = ApiTransport { request ->
                requests.add(request)
                json(MANIFEST)
            },
            assetsBaseUrl = "  $BASE/bucket///  ",
        )

        assertTrue(requests.isEmpty())
        assertEquals(URI("$BASE/bucket/objects/cycle4.pdf"), resolver.tryResolve(CYCLE))
        assertEquals(URI("$BASE/bucket/objects/year%205785.pdf"), resolver.tryResolve("year:5785"))
        assertEquals(URI("$BASE/bucket/objects/month578512.pdf"), resolver.tryResolve("month:578512"))
        assertNull(resolver.tryResolve("cycle:99"))

        val request = requests.single()
        assertEquals("GET", request.method)
        assertEquals(URI("$BASE/bucket/generated/calendar-pdf/manifest.json"), request.uri)
        assertEquals(mapOf("Cache-Control" to "no-cache, no-store"), request.headers)
        assertTrue(request.body.isEmpty())
    }

    /** A cached document remains valid until its TTL boundary. */
    @Test
    fun `renews a successful manifest when its TTL expires`() {
        var now = 0L
        var requests = 0
        val resolver = CalendarPdfAssetResolver(
            transport = ApiTransport { json(MANIFEST.replace("cycle4.pdf", "cycle4-${++requests}.pdf")) },
            assetsBaseUrl = BASE,
            cacheTtlMillis = 60_000,
            nowMillis = { now },
        )

        assertEquals(URI("$BASE/objects/cycle4-1.pdf"), resolver.tryResolve(CYCLE))
        now = 59_999L
        assertEquals(URI("$BASE/objects/cycle4-1.pdf"), resolver.tryResolve(CYCLE))
        now = 60_000L
        assertEquals(URI("$BASE/objects/cycle4-2.pdf"), resolver.tryResolve(CYCLE))
        assertEquals(2, requests)
    }

    /** Missing or empty manifest entries leave the fallback to the caller. */
    @Test
    fun `returns no artifact for missing maps rows and object keys`() {
        listOf(
            """{"version":1}""",
            """{"version":1,"artifacts":null}""",
            """{"version":1,"artifacts":{}}""",
            """{"version":1,"artifacts":{"cycle:4":null}}""",
            """{"version":1,"artifacts":{"cycle:4":{}}}""",
            """{"version":1,"artifacts":{"cycle:4":{"object":""}}}""",
        ).forEach { body ->
            val resolver = CalendarPdfAssetResolver(ApiTransport { json(body) }, BASE)
            assertNull(body, resolver.tryResolve(CYCLE))
        }
    }

    /** Malformed object keys cannot escape the configured assets prefix. */
    @Test
    fun `does not resolve malformed or non bucket relative object URLs`() {
        listOf(
            "objects/malformed%.pdf",
            "https://elsewhere.example/report.pdf",
            "//elsewhere.example/report.pdf",
            "/objects/report.pdf",
            "../report.pdf",
            "objects/%2e%2e/report.pdf",
            "objects/report.pdf?other=path",
            "objects/report.pdf#fragment",
        ).forEach { key ->
            val body = MANIFEST.replace("objects/cycle4.pdf", key)
            val resolver = CalendarPdfAssetResolver(ApiTransport { json(body) }, "$BASE/bucket")
            assertNull(key, resolver.tryResolve(CYCLE))
        }
    }

    /** Only successfully fetched version-one documents enter the cache. */
    @Test
    fun `retries unsuccessful responses invalid manifests and transport failures`() {
        val outcomes: List<() -> ApiHttpResponse> = listOf(
            { ApiHttpResponse(503, MANIFEST.toByteArray()) },
            { json("not json") },
            { json("null") },
            { json("""{"version":2}""") },
            { json("""{"version":1,"artifacts":[]}""") },
            { throw IOException("offline") },
        )
        outcomes.forEach { fail ->
            var attempts = 0
            val transport = ApiTransport { if (++attempts == 1) fail() else json(MANIFEST) }
            val resolver = CalendarPdfAssetResolver(transport, BASE)
            assertNull(resolver.tryResolve(CYCLE))
            assertEquals(URI("$BASE/objects/cycle4.pdf"), resolver.tryResolve(CYCLE))
            assertEquals(2, attempts)
        }
    }

    /** A delayed response is shared by concurrent lookups. */
    @Test
    fun `concurrent lookups share a delayed manifest`() {
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)
        val requests = AtomicInteger()
        val resolver = CalendarPdfAssetResolver(
            transport = ApiTransport {
                requests.incrementAndGet()
                started.countDown()
                assertTrue(release.await(5, TimeUnit.SECONDS))
                json(MANIFEST)
            },
            assetsBaseUrl = BASE,
        )
        val workers = Executors.newFixedThreadPool(2)
        try {
            val cycle = workers.submit<URI?> { resolver.tryResolve(CYCLE) }
            assertTrue(started.await(5, TimeUnit.SECONDS))
            val month = workers.submit<URI?> { resolver.tryResolve("month:578512") }
            release.countDown()
            assertEquals(URI("$BASE/objects/cycle4.pdf"), cycle.get(5, TimeUnit.SECONDS))
            assertEquals(URI("$BASE/objects/month578512.pdf"), month.get(5, TimeUnit.SECONDS))
            assertEquals(1, requests.get())
        } finally {
            release.countDown()
            workers.shutdownNow()
        }
    }

    private fun json(body: String) = ApiHttpResponse(200, body.toByteArray())

    private companion object {
        private const val BASE = "https://assets.example"
        private const val CYCLE = "cycle:4"
        private const val MANIFEST = """
            {
              "version": 1,
              "fingerprint": "publish-123",
              "artifacts": {
                "cycle:4": {"object":"objects/cycle4.pdf","bytes":42},
                "year:5785": {"object":"objects/year%205785.pdf"},
                "month:578512": {"object":"objects/month578512.pdf"}
              }
            }
        """
    }
}
