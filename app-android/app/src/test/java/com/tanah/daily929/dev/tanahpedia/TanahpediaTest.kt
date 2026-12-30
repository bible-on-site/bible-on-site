package com.tanah.daily929.dev.tanahpedia

import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.network.ApiHttpResponse
import com.tanah.daily929.dev.network.GraphQLOperationClient
import com.tanah.daily929.dev.network.ReaderGraphQLService
import com.tanah.daily929.dev.reader.perushim.ReadingTimeFormatter
import com.tanah.daily929.dev.reader.progress.ReadingProgressUnit
import com.tanah.daily929.dev.restoration.ShellStateSnapshot
import java.io.IOException
import java.net.URI
import java.time.Instant
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Tanahpedia browsing, navigation and network contracts. */
class TanahpediaTest {
    /** Parent presets search descendants while leaf presets stay narrow. */
    @Test
    fun `category search includes children unless a specific subcategory is selected`() {
        val parents = mapOf(
            PERSON to listOf("PROPHET", "KING", "TANAH_COMMENTATOR"),
            "EVENT" to listOf(WAR),
            "SAYING" to listOf("PROPHECY"),
            "OBJECT" to listOf("TEMPLE_TOOL", "ASTRONOMICAL_OBJECT"),
            "ANIMAL" to listOf("BEHEMA", "CHAYA", "OF", "SHERETZ", "TAHOR", "TAMEH"),
            "SEFER" to listOf("TANAH_SEFER"),
        )
        parents.forEach { (parent, children) ->
            assertEquals(listOf(parent) + children, TanahpediaTaxonomy.searchPreset(parent, null))
        }
        assertEquals(listOf("KING"), TanahpediaTaxonomy.searchPreset(PERSON, "KING"))
        assertEquals(listOf(WAR), TanahpediaTaxonomy.searchPreset(WAR, null))
        assertEquals(listOf("PLACE"), TanahpediaTaxonomy.searchPreset("PLACE", null))
    }

    /** Mirrors the landing taxonomy and the listing-specific filters. */
    @Test
    fun taxonomyAndFilters() {
        assertEquals(
            listOf("אישים", "מקומות", "אירועים", "אמרות", "חפצים", "בעלי חיים", "צמחים", "ספרים", "עמים"),
            TanahpediaTaxonomy.hierarchy.map { it.label },
        )
        assertEquals(listOf("PROPHET", "KING"), TanahpediaTaxonomy.filters(PERSON).map { it.sub })
        assertEquals(
            listOf("BEHEMA", "CHAYA", "OF", "SHERETZ", "TAHOR", "TAMEH"),
            TanahpediaTaxonomy.filters("ANIMAL").map { it.sub },
        )
        assertTrue(TanahpediaTaxonomy.filters("EVENT").isEmpty())
        assertEquals("מפרשי התנ\"ך", TanahpediaTaxonomy.find("TANAH_COMMENTATOR")?.label)
    }

    /** Exact names do not make a synonym request, and aliases resolve at most once. */
    @Test
    fun synonymResolution() {
        val detail = mockApi { DETAIL_RESPONSE }.entry(ABRAHAM)
        val entry: (String) -> PediaDetail? = { detail.takeIf { _ -> it == ABRAHAM } }
        val target = PediaSynonym("1", ABRAHAM, ABRAHAM, null)
        assertEquals(PediaEntryResult.Found(detail!!), resolvePediaEntry(ABRAHAM, entry) { error("unexpected alias") })
        assertEquals(PediaEntryResult.Found(detail), resolvePediaEntry("אברם", entry) { listOf(target) })
        val choices = listOf(target, target.copy(uniqueName = "שרה"))
        assertEquals(PediaEntryResult.Ambiguous(choices), resolvePediaEntry(UNKNOWN_SLUG, entry) { choices })
        assertEquals(PediaEntryResult.NotFound, resolvePediaEntry(UNKNOWN_SLUG, entry) { emptyList() })
        assertEquals(PediaEntryResult.NotFound, resolvePediaEntry(UNKNOWN_SLUG, entry) { listOf(choices.last()) })
    }

    /** The one detail request includes ordered images and reading metadata. */
    @Test
    fun detailPayload() {
        var calls = 0
        val detail = checkNotNull(mockApi { body ->
            calls++
            assertTrue(body.contains("progressUnits"))
            assertTrue(body.contains("entityImages"))
            DETAIL_RESPONSE
        }.entry(ABRAHAM))
        assertEquals(1, calls)
        assertEquals(listOf("entry", "second", "first"), detail.orderedImages.map { it.id })
        assertTrue(ReadingTimeFormatter.formatReadingTimeLabel(detail.readingMetric?.estimatedSeconds)!!
            .startsWith("זמן קריאה משוער:"))
        val units = detail.progressUnits.map { ReadingProgressUnit(it.key, it.wordCount, it.cumulativeWords) }
        assertEquals(0.4f, pediaProgress(50f, 100, units, detail.readingMetric?.wordCount, false), 0.001f)
        assertEquals(1f, pediaProgress(50f, 100, units, detail.readingMetric?.wordCount, true), 0.001f)
        assertEquals(0f, pediaProgress(50f, 100, emptyList(), null, false), 0.001f)
    }

    /** Occurrences retain segment context and target the requested pasuk. */
    @Test
    fun occurrenceTarget() {
        val target = PediaOccurrence(9, 3, 2, 6).toTarget()
        assertEquals(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, 9, 3), target?.readerRoute)
        assertEquals(2 to 6, target?.let { it.segmentStart to it.segmentEnd })
        assertNull(PediaOccurrence(0, 3, null, null).toTarget())
        assertNull(PediaOccurrence(9, 0, null, null).toTarget())
    }

    /** Offsets count server results, not unique rows, and empty pages terminate. */
    @Test
    fun pagination() {
        val first = (1..TanahpediaRepository.PAGE_SIZE).map { PediaEntity("$it", PERSON, "$it") }
        val full = PediaPagination().append(first)
        assertTrue(full.hasMore)
        val next = full.append(listOf(first.last(), PediaEntity("51", PERSON, "new")))
        assertEquals(51, next.rows.size)
        assertEquals(52, next.offset)
        assertFalse(next.hasMore)
        assertFalse(full.append(emptyList()).hasMore)
    }

    /** A network failure stays distinguishable from a successful empty result. */
    @Test
    fun offlineThenRetry() = runBlocking {
        var online = false
        val repository = TanahpediaRepository(mockApi {
            if (!online) throw IOException("offline")
            """{"data":{"tanahpediaEntities":[]}}"""
        })
        assertEquals(PediaLoad.Failed, loadPedia { repository.page(PERSON, null, 0) })
        online = true
        assertEquals(PediaLoad.Ready(emptyList<PediaEntity>()), loadPedia { repository.page(PERSON, null, 0) })
    }

    /** The Hebrew day advances after Jerusalem tzeit and is sent with Hebrew month numbering. */
    @Test
    fun todayVariables() {
        val before = pediaDate(Instant.parse("2026-12-26T10:00:00Z").toEpochMilli())
        val after = pediaDate(Instant.parse("2026-12-26T20:00:00Z").toEpochMilli())
        assertEquals(before.month, after.month)
        assertEquals(before.day + 1, after.day)
        val api = mockApi {
            val variables = Json.parseToJsonElement(it).jsonObject.getValue("variables").jsonObject
            assertEquals(after.day.toString(), variables.getValue("hebrewDay").jsonPrimitive.content)
            assertEquals(after.month.toString(), variables.getValue("hebrewMonth").jsonPrimitive.content)
            """{"data":{"tanahpediaTodayEntities":[]}}"""
        }
        assertTrue(api.todayEntities(after.month, after.day).isEmpty())
    }

    /** Search is capped and omits the category argument when unscoped. */
    @Test
    fun searchLimitAndScope() {
        val api = mockApi {
            val variables = Json.parseToJsonElement(it).jsonObject.getValue("variables").jsonObject
            assertEquals("50", variables.getValue("limit").jsonPrimitive.content)
            assertFalse("categories" in variables)
            """{"data":{"searchTanahpediaEntries":[]}}"""
        }
        assertTrue(api.search(ABRAHAM, 100, emptyList()).isEmpty())
        val entry = PediaSearchHit("1", ABRAHAM, ABRAHAM, null, 10)
        val navigableSlugs = listOf(entry, entry.copy(uniqueName = "/"))
            .map(PediaSearchHit::uniqueName)
            .filter(::validPediaSlug)
        assertEquals(listOf(ABRAHAM), navigableSlugs)
        assertEquals(ShellRoute.TanahpediaEntry(ABRAHAM), ShellRoute.TanahpediaEntry(navigableSlugs.single()))
    }

    /** Site entry links decode once; external and unsupported shapes never become native routes. */
    @Test
    fun linksAndSnapshot() {
        assertEquals("אב", pediaSlug("/pedia/%D7%90%D7%91"))
        assertNull(pediaSlug("https://example.org/pedia/אב"))
        assertNull(pediaSlug("/pedia/אב/בן"))
        assertNull(pediaSlug("/pedia/%2F"))
        val routes = listOf(
            ShellRoute.Home, TANAH_PEDIA_ROUTE, ShellRoute.TanahpediaCategory(PERSON, "KING"),
            ShellRoute.TanahpediaEntry("א; ב"),
        )
        assertEquals(routes.drop(1), ShellStateSnapshot.deserialize(ShellStateSnapshot.serialize(routes))?.routes)
        assertNull(ShellStateSnapshot.deserialize("v2;transient,0,0;tanahpediaCategory,PLACE,KING"))
    }
}

private fun mockApi(reply: (String) -> String) = TanahpediaGraphQL(
    ReaderGraphQLService(GraphQLOperationClient(URI("https://example.org/graphql"), { request ->
        ApiHttpResponse(200, reply(request.body.toString(Charsets.UTF_8)).toByteArray())
    })),
)

private fun image(id: String, order: Int, imageId: String = id) = """
    {"id":"$id","ownerKind":"ENTRY","ownerId":"1","sortOrder":$order,"isPrimary":false,
     "image":{"imageId":"$imageId","url":"https://example.org/$imageId","isPublicDomain":true}}
""".trimIndent()

private const val PERSON = "PERSON"
private const val WAR = "WAR"
private const val ABRAHAM = "אברהם"
private const val UNKNOWN_SLUG = "שם"

private val DETAIL_RESPONSE = """
    {"data":{"tanahpediaEntry":{"id":"1","uniqueName":"אברהם","title":"אברהם","content":"<p>אברהם</p>",
    "entities":[{"entityId":"1","entityType":"PERSON","entityName":"אברהם"}],
    "occurrences":[{"perekId":9,"pasukNumber":3,"segmentStart":2,"segmentEnd":6}],
    "readingMetric":{"wordCount":100,"estimatedSeconds":60,"wordsPerMinute":100,"calcVersion":1},
    "progressUnits":[{"key":"1","wordCount":80,"cumulativeWords":80}],
    "images":[${image("entry", 5)}],
    "entityImages":[${image("second", 2)},${image("first", 1)},${image("first-copy", 1, "first")}]}}}
""".trimIndent()
