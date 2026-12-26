package com.tanah.daily929.dev.tanahpedia

import android.content.Context
import com.tanah.daily929.dev.composition.AndroidReaderGraphQLFactory
import com.tanah.daily929.dev.network.GraphQLOperationException
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull

internal sealed interface PediaEntryResult {
    data class Found(val detail: PediaDetail) : PediaEntryResult
    data class Ambiguous(val targets: List<PediaSynonym>) : PediaEntryResult
    data object NotFound : PediaEntryResult
}

internal fun resolvePediaEntry(
    slug: String,
    entry: (String) -> PediaDetail?,
    synonyms: (String) -> List<PediaSynonym>,
): PediaEntryResult {
    entry(slug)?.let { return PediaEntryResult.Found(it) }
    val targets = synonyms(slug).distinctBy { it.uniqueName }.filter { validPediaSlug(it.uniqueName) }
    return when {
        targets.isEmpty() -> PediaEntryResult.NotFound
        targets.size > 1 -> PediaEntryResult.Ambiguous(targets)
        else -> entry(targets.single().uniqueName)?.let { PediaEntryResult.Found(it) } ?: PediaEntryResult.NotFound
    }
}

internal sealed interface PediaLoad<out T> {
    data object Loading : PediaLoad<Nothing>
    data object Failed : PediaLoad<Nothing>
    data class Ready<T>(val value: T) : PediaLoad<T>
}

internal suspend fun <T> loadPedia(block: suspend () -> T): PediaLoad<T> = try {
    PediaLoad.Ready(block())
} catch (_: IOException) {
    PediaLoad.Failed
} catch (_: GraphQLOperationException) {
    PediaLoad.Failed
}

internal class TanahpediaRepository(private val api: TanahpediaGraphQL) {
    suspend fun landing(utcMillis: Long) = coroutineScope {
        val date = pediaDate(utcMillis)
        val counts = async(Dispatchers.IO) { api.categoryCounts().associate { it.category to it.count } }
        val today = async(Dispatchers.IO) { api.todayEntities(date.month, date.day) }
        val recent = async(Dispatchers.IO) { api.recentEntries() }
        PediaLanding(counts.await(), today.await(), recent.await(), date.toDateNumber())
    }

    suspend fun homepage(type: String) = withContext(Dispatchers.IO) { api.categoryHomepage(type) }

    suspend fun page(type: String, sub: String?, offset: Int) = withContext(Dispatchers.IO) {
        api.entities(type, sub, PAGE_SIZE, offset)
    }

    suspend fun entry(slug: String) = withContext(Dispatchers.IO) {
        resolvePediaEntry(slug, api::entry, api::synonymTargets)
    }

    suspend fun family(entityId: String) = withContext(Dispatchers.IO) { api.personFamily(entityId) }

    suspend fun placeGeometries(entryId: String?) = withContext(Dispatchers.IO) {
        api.placeGeometries(entryId).mapNotNull(PediaPlaceGeometry::toMapPlace)
    }

    suspend fun search(phrase: String, categories: List<String>?): List<PediaSearchHit> {
        // The platform HTTP client is blocking; a single bounded worker prevents stale queries from piling up.
        val request = searchScope.async { api.search(phrase, SEARCH_LIMIT, categories) }
        return try {
            withTimeoutOrNull(SEARCH_BUDGET_MILLIS) { request.await() }
                ?: throw IOException("Tanahpedia search deadline exceeded")
        } finally {
            request.cancel()
        }
    }

    companion object {
        const val PAGE_SIZE = 50
        private const val SEARCH_LIMIT = 50
        private const val SEARCH_BUDGET_MILLIS = 8_000L
        private val searchScope = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))
    }
}

internal data class PediaLanding(
    val counts: Map<String, Int>,
    val today: List<PediaEntity>,
    val recent: List<PediaEntry>,
    val dateNumber: Int,
)

internal fun createTanahpediaRepository(context: Context) =
    TanahpediaRepository(TanahpediaGraphQL(AndroidReaderGraphQLFactory.create(context)))
