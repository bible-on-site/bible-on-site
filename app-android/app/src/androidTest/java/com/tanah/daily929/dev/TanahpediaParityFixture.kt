package com.tanah.daily929.dev

import com.tanah.daily929.dev.network.ApiHttpResponse
import com.tanah.daily929.dev.network.GraphQLOperationClient
import com.tanah.daily929.dev.network.ReaderGraphQLService
import com.tanah.daily929.dev.tanahpedia.TanahpediaGraphQL
import com.tanah.daily929.dev.tanahpedia.TanahpediaRepository
import java.io.IOException
import java.net.URI
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** One typed Tanahpedia GraphQL request observed by the fixture transport. */
internal data class TanahpediaFixtureRequest(val operation: String, val variables: JsonObject)

/** Deterministic API transport behind the production repository and GraphQL operation classes. */
internal class TanahpediaParityFixture {
    val requests = ConcurrentLinkedQueue<TanahpediaFixtureRequest>()
    private val reachable = AtomicBoolean(true)
    val repository = TanahpediaRepository(
        TanahpediaGraphQL(
            ReaderGraphQLService(GraphQLOperationClient(URI("https://example.org/graphql"), { request ->
                respond(request.body.toString(Charsets.UTF_8))
            })),
        ),
    )

    fun setOnline(online: Boolean) {
        reachable.set(online)
    }

    fun operations(name: String) = requests.filter { it.operation == name }

    private fun respond(body: String): ApiHttpResponse {
        val request = Json.parseToJsonElement(body).jsonObject
        val operation = request.getValue("operationName").jsonPrimitive.content
        val variables = request["variables"] as? JsonObject ?: buildJsonObject {}
        requests += TanahpediaFixtureRequest(operation, variables)
        if (!reachable.get()) throw IOException("fixture offline")
        val simple = SIMPLE_RESPONSES[operation]
        if (simple != null) return response(simple.first, simple.second)
        return when (operation) {
            "TanahpediaEntry" -> response(
                "tanahpediaEntry",
                if (variables.getValue("uniqueName").jsonPrimitive.content == CANONICAL_SLUG) detailJson() else "null",
            )
            "TanahpediaSynonymTargets" -> response(
                "tanahpediaSynonymTargets",
                if (variables.getValue("name").jsonPrimitive.content == ALIAS_SLUG) SYNONYMS else "[]",
            )
            else -> error("Unexpected Tanahpedia operation: $operation")
        }
    }

    private fun response(field: String, payload: String): ApiHttpResponse =
        ApiHttpResponse(200, """{"data":{"$field":$payload}}""".toByteArray())

    private fun detailJson(): String {
        return """
            {"id":"entry-1","uniqueName":"$CANONICAL_SLUG","title":"$CANONICAL_TITLE",
            "content":"<p>$BODY_MARKER <a href=\"/pedia/יעקב\">יעקב</a></p>",
            "updatedAt":"2026-01-01T00:00:00Z",
            "entities":[
              {"entityId":"object-1","entityType":"OBJECT","entityName":"$LINKED_OBJECT"},
              {"entityId":"event-1","entityType":"EVENT","entityName":"$LINKED_EVENT"}
            ],
            "occurrences":[{"perekId":11,"pasukNumber":3,"segmentStart":1,"segmentEnd":2}],
            "readingMetric":{"wordCount":240,"estimatedSeconds":120,"wordsPerMinute":120,"calcVersion":1,"sourceHash":"fixture"},
            "progressUnits":[{"key":"body","wordCount":240,"cumulativeWords":240}],
            "images":[${imageLink("entry-link", "entry-image", ENTRY_ALT, ENTRY_CAPTION, 4)}],
            "entityImages":[
              ${imageLink("entity-link", "entity-image", ENTITY_ALT, ENTITY_CAPTION, 1)},
              ${imageLink("entity-copy", "entity-image", ENTITY_ALT, ENTITY_CAPTION, 2)}
            ]}
        """.trimIndent().replace('\n', ' ')
    }

    private fun imageLink(id: String, imageId: String, alt: String, caption: String, order: Int) = """
        {"id":"$id","ownerKind":"ENTRY","ownerId":"entry-1","sortOrder":$order,"isPrimary":false,
        "image":{"imageId":"$imageId","url":"https://images.example.org/$imageId.webp","width":32,"height":8,
        "altText":"$alt","caption":"$caption","creator":"צלם בדיקה","creditLine":"קרדיט בדיקה",
        "sourceName":"מקור בדיקה","sourceUrl":"https://source.example.org/$imageId",
        "licenseName":"נחלת הכלל","licenseUrl":"https://license.example.org/pd",
        "isPublicDomain":true,"modifications":null}}
    """.trimIndent().replace('\n', ' ')

    companion object {
        const val CANONICAL_SLUG = "אברהם"
        const val ALIAS_SLUG = "אברם"
        const val CANONICAL_TITLE = "אברהם אבינו"
        const val TODAY_ENTITY = "צאת מצרים"
        const val TODAY_ENTRY = "יציאת מצרים"
        const val CATEGORY_ENTITY = "מלחמת בדיקה"
        const val LINKED_OBJECT = "אלת הדבר"
        const val LINKED_EVENT = "ברית בין הבתרים"
        const val BODY_MARKER = "תוכן הערך הקנוני"
        const val ENTRY_ALT = "תמונת הערך הקנוני"
        const val ENTITY_ALT = "תמונת הישות המקושרת"
        const val ENTRY_CAPTION = "כיתוב תמונת הערך"
        const val ENTITY_CAPTION = "כיתוב תמונת הישות"
        private val SIMPLE_RESPONSES = mapOf(
            "TanahpediaCategoryCounts" to ("tanahpediaCategoryCounts" to "[]"),
            "TanahpediaRecentEntries" to ("tanahpediaRecentEntries" to "[]"),
            "TanahpediaTodayEntities" to ("tanahpediaTodayEntities" to TODAY_ENTITIES),
            "TanahpediaCategoryHomepage" to ("tanahpediaCategoryHomepage" to "null"),
            "TanahpediaEntities" to ("tanahpediaEntities" to CATEGORY_ENTITIES),
            "TanahpediaPersonFamily" to ("tanahpediaPersonFamily" to "null"),
            "TanahpediaPlaceGeometries" to ("tanahpediaPlaceGeometries" to "[]"),
            "SearchTanahpediaEntries" to ("searchTanahpediaEntries" to "[]"),
        )
        private const val TODAY_ENTITIES = """
            [{"entityId":"today-1","entityType":"EVENT","entityName":"צאת מצרים",
              "linkedEntries":[{"id":"today-entry","uniqueName":"יציאת-מצרים","title":"יציאת מצרים"}]}]
        """
        private const val CATEGORY_ENTITIES = """
            [{"entityId":"war-1","entityType":"WAR","entityName":"מלחמת בדיקה","linkedEntries":[]}]
        """
        private const val SYNONYMS = """
            [{"entryId":"entry-1","uniqueName":"אברהם","title":"אברהם אבינו","label":"אברם"}]
        """
    }
}
