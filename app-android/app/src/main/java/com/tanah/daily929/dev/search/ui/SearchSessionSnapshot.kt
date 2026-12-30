package com.tanah.daily929.dev.search.ui

import com.tanah.daily929.dev.search.SearchFilterState
import com.tanah.daily929.dev.search.SearchKind
import com.tanah.daily929.dev.search.SearchSort
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/** One restorable search-surface session — query plus every user-controlled execution input. */
internal data class SearchSessionSnapshot(
    val query: String,
    val kinds: Set<SearchKind>,
    val sefarim: Set<Int>,
    val sorting: SearchSort,
    val resultsLimit: Int,
    val visibleCount: Int = resultsLimit,
)

/**
 * Versioned JSON codec of [SearchSessionSnapshot]. Corrupt payloads restore
 * nothing atomically, matching the shell navigation snapshot discipline;
 * valid empty kind/sefer sets remain valid because they are explicit user
 * selections (`ללא בחירה`).
 */
internal object SearchSessionSnapshotCodec {
    private const val VERSION = 1

    /** Serializes [session] as one atomic JSON payload suitable for `rememberSaveable`. */
    fun serialize(session: SearchSessionSnapshot): String = buildJsonObject {
        put("v", JsonPrimitive(VERSION))
        put("query", JsonPrimitive(session.query))
        put("kinds", JsonArray(session.kinds.sorted().map { JsonPrimitive(it.name) }))
        put("sefarim", JsonArray(session.sefarim.sorted().map { JsonPrimitive(it) }))
        put("sorting", JsonPrimitive(session.sorting.name))
        put("resultsLimit", JsonPrimitive(session.resultsLimit))
        put("visibleCount", JsonPrimitive(session.visibleCount))
    }.toString()

    /** Validates and restores [payload], returning null for any malformed or out-of-range field. */
    fun deserialize(payload: String?): SearchSessionSnapshot? = runCatching {
        deserializeValidating(payload)
    }.getOrNull()

    private fun deserializeValidating(payload: String?): SearchSessionSnapshot {
        val root = payload?.let { Json.parseToJsonElement(it).jsonObject } ?: invalidSnapshot()
        if (numericInt(root["v"]) != VERSION) {
            invalidSnapshot()
        }
        val queryPrimitive = root["query"] as? JsonPrimitive ?: invalidSnapshot()
        val query = queryPrimitive.takeIf { it.isString }?.content ?: invalidSnapshot()
        val kinds = parseKinds(root["kinds"] as? JsonArray)
        val sefarim = parseSefarim(root["sefarim"] as? JsonArray)
        val sorting = root["sorting"]?.jsonPrimitive?.content
            ?.let { name -> SearchSort.entries.firstOrNull { it.name == name } }
            ?: invalidSnapshot()
        val resultsLimit = numericInt(root["resultsLimit"])
            ?.takeIf { it in 1..MAX_RESULTS_LIMIT }
            ?: invalidSnapshot()
        val visibleCount = root["visibleCount"]?.let { value ->
            numericInt(value)?.takeIf { it in resultsLimit..MAX_RESULTS_LIMIT } ?: invalidSnapshot()
        } ?: resultsLimit
        return SearchSessionSnapshot(query, kinds, sefarim, sorting, resultsLimit, visibleCount)
    }

    /** Validation failure is private control flow; the public codec degrades it atomically to no session. */
    private fun invalidSnapshot(): Nothing = throw IllegalArgumentException("invalid search session snapshot")

    /** Numeric JSON primitive value — quoted digits are schema corruption, never a number. */
    private fun numericInt(element: kotlinx.serialization.json.JsonElement?): Int? =
        (element as? JsonPrimitive)?.takeIf { !it.isString }?.intOrNull

    private fun parseKinds(array: JsonArray?): Set<SearchKind> {
        val validArray = array ?: invalidSnapshot()
        val kinds = validArray.map { element ->
            val name = runCatching { element.jsonPrimitive.content }.getOrNull() ?: invalidSnapshot()
            SearchKind.entries.firstOrNull { it.name == name } ?: invalidSnapshot()
        }
        return kinds.toSet().takeIf { it.size == kinds.size } ?: invalidSnapshot()
    }

    private fun parseSefarim(array: JsonArray?): Set<Int> {
        val validArray = array ?: invalidSnapshot()
        val sefarim = validArray.map { element ->
            val seferId = numericInt(element) ?: invalidSnapshot()
            if (seferId !in SearchFilterState.FIRST_SEFER_ID..SearchFilterState.LAST_SEFER_ID) {
                invalidSnapshot()
            }
            seferId
        }
        return sefarim.toSet().takeIf { it.size == sefarim.size } ?: invalidSnapshot()
    }

    private const val MAX_RESULTS_LIMIT = 50
}

/** Captures every user-controlled execution input for saveable restoration. */
internal fun SearchScreenState.sessionSnapshot(): SearchSessionSnapshot = SearchSessionSnapshot(
    query = query,
    kinds = filters.enabledKinds(),
    sefarim = filters.enabledSefarim(),
    sorting = controller.sorting,
    resultsLimit = controller.resultsLimit,
    visibleCount = resultWindow.size,
)

/** Restores a validated session without recording history; the next open re-runs its query. */
internal fun SearchScreenState.restoreSession(session: SearchSessionSnapshot) {
    query = session.query
    resultPool = emptyList()
    availabilityMessage = ""
    errorMessage = ""
    for (kind in SearchKind.entries) {
        filters.setKindEnabled(kind, kind in session.kinds)
    }
    for (seferId in SearchFilterState.FIRST_SEFER_ID..SearchFilterState.LAST_SEFER_ID) {
        filters.setSeferEnabled(seferId, seferId in session.sefarim)
    }
    controller.sorting = session.sorting
    controller.resultsLimit = session.resultsLimit
    resultWindow = SearchResultWindow.start(session.resultsLimit, session.visibleCount)
    if (query.isBlank()) {
        recentSearches = controller.history.read()
    }
    filterVersion++
}
