package com.tanah.daily929.dev

import com.tanah.daily929.dev.network.ApiHttpResponse
import com.tanah.daily929.dev.network.GraphQLOperationClient
import com.tanah.daily929.dev.network.ReaderGraphQLService
import com.tanah.daily929.dev.tanahpedia.TanahpediaGraphQL
import com.tanah.daily929.dev.tanahpedia.TanahpediaRepository
import java.net.URI
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

internal class TanahpediaCategoryPagingFixture(
    private val empty: Boolean = false,
    failSecondPageOnce: Boolean = false,
) {
    val offsets = ConcurrentLinkedQueue<Int>()
    private val failNext = AtomicBoolean(failSecondPageOnce)
    val repository = TanahpediaRepository(
        TanahpediaGraphQL(
            ReaderGraphQLService(GraphQLOperationClient(URI("https://example.org/graphql"), { request ->
                respond(request.body.toString(Charsets.UTF_8))
            })),
        ),
    )

    private fun respond(body: String): ApiHttpResponse {
        val request = Json.parseToJsonElement(body).jsonObject
        val name = request.getValue("operationName").jsonPrimitive.content
        return when (name) {
            "TanahpediaCategoryCounts" -> response("tanahpediaCategoryCounts", "[]")
            "TanahpediaRecentEntries" -> response("tanahpediaRecentEntries", "[]")
            "TanahpediaTodayEntities" -> response("tanahpediaTodayEntities", "[]")
            "TanahpediaCategoryHomepage" -> response("tanahpediaCategoryHomepage", "null")
            "TanahpediaEntities" -> page(request.getValue("variables").jsonObject)
            else -> error("Unexpected Tanahpedia operation: $name")
        }
    }

    private fun page(variables: JsonObject): ApiHttpResponse {
        check(variables.getValue("entityType").jsonPrimitive.content == "EVENT")
        check(variables.getValue("limit").jsonPrimitive.int == PAGE_SIZE)
        val offset = variables.getValue("offset").jsonPrimitive.int
        offsets += offset
        val entities = when (offset) {
            0 -> if (empty) emptyList() else (1..PAGE_SIZE).map { entity(it, "אירוע $it") }
            PAGE_SIZE -> {
                if (failNext.getAndSet(false)) return ApiHttpResponse(500, ByteArray(0))
                listOf(entity(PAGE_SIZE, OVERLAP_ALIAS), entity(PAGE_SIZE + 1, FINAL_ENTITY))
            }
            else -> error("Unexpected Tanahpedia page offset: $offset")
        }
        return response("tanahpediaEntities", entities.joinToString(prefix = "[", postfix = "]"))
    }

    private fun entity(id: Int, name: String): String =
        """{"entityId":"$id","entityType":"EVENT","entityName":"$name"}"""

    private fun response(field: String, payload: String): ApiHttpResponse =
        ApiHttpResponse(200, """{"data":{"$field":$payload}}""".toByteArray())

    companion object {
        private const val PAGE_SIZE = TanahpediaRepository.PAGE_SIZE
        const val LAST_FIRST_PAGE_ENTITY = "אירוע $PAGE_SIZE"
        const val OVERLAP_ALIAS = "כפילות מעמוד שני"
        const val FINAL_ENTITY = "האירוע האחרון"
    }
}
