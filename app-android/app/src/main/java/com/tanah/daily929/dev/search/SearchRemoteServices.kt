package com.tanah.daily929.dev.search

import com.tanah.daily929.dev.network.HttpRequestCancelledException
import com.tanah.daily929.dev.network.ReaderGraphQLService
import com.tanah.daily929.dev.network.SearchArticlesOperation
import com.tanah.daily929.dev.network.SearchTanahpediaEntriesOperation
import java.util.concurrent.BlockingQueue
import java.util.concurrent.Executor
import kotlin.math.roundToInt

/** One bounded remote-search dispatch: input, worker lane, completion queue and cancellation probe. */
class SearchRemoteRequest(
    val phrase: String,
    val limit: Int,
    val remoteLane: Executor,
    val completions: BlockingQueue<SearchRemoteMerge>,
    val isCancelled: () -> Boolean,
)

/**
 * Production remote-search starters — each dispatches the blocking GraphQL
 * call onto the remote lane immediately (the in-flight contract) and posts
 * the merge into the pipeline's completion queue when done. Failures degrade
 * to availability notes inside the merge, never throw — exactly the
 * reference's failure boundary. The typed operations carry the contractual
 * end-to-end timeout, while the caller's cancellation probe aborts superseded
 * requests so a stalled response cannot retain sockets or worker capacity
 * after its search version is dead.
 */
object SearchRemoteServices {
    /** The article failure-copy variants — exact reference strings. */
    const val ARTICLES_OFFLINE_MESSAGE = "חיפוש תוכן מאמרים זמין רק עם חיבור רשת"

    /** Article request-failure copy. */
    const val ARTICLES_FAILURE_MESSAGE = "חיפוש תוכן מאמרים דורש חיבור רשת תקין"

    /** Tanahpedia failure copy. */
    const val TANAHPEDIA_FAILURE_MESSAGE = "חיפוש התנכפדיה אינו זמין כרגע"

    /** Remote semantic scores scale into the local 0-110 range exactly like the reference. */
    private const val ARTICLE_SCORE_SCALE = 100.0

    /** Starts the article search on the request's lane, posting completion into its queue. */
    fun startArticleSearch(
        service: ReaderGraphQLService?,
        request: SearchRemoteRequest,
    ): SearchRemoteMerge {
        val merge = QueuedMerge()
        request.remoteLane.execute {
            request.completions.put(merge.apply {
                outcome = runArticleSearch(service, request.phrase, request.limit, request.isCancelled)
            })
        }
        return merge
    }

    /** Starts the Tanahpedia search on the request's lane, posting completion into its queue. */
    fun startTanahpediaSearch(
        executor: TanahpediaSearchExecutor?,
        request: SearchRemoteRequest,
    ): SearchRemoteMerge {
        val merge = QueuedMerge()
        request.remoteLane.execute {
            request.completions.put(merge.apply {
                outcome = runTanahpediaSearch(executor, request.phrase, request.limit, request.isCancelled)
            })
        }
        return merge
    }

    /** The reference failure boundary — a request failure degrades to availability copy, never a crash. */
    @Suppress("TooGenericExceptionCaught")
    private fun runArticleSearch(
        service: ReaderGraphQLService?,
        phrase: String,
        limit: Int,
        isCancelled: () -> Boolean,
    ): RemoteSearchOutcome? {
        if (service == null) {
            return RemoteSearchOutcome.Unavailable(ARTICLES_OFFLINE_MESSAGE)
        }
        return try {
            val page = service.searchArticles(phrase, limit, isCancelled = isCancelled)
            if (isCancelled()) {
                null
            } else if (page == null) {
                RemoteSearchOutcome.Unavailable(ARTICLES_OFFLINE_MESSAGE)
            } else {
                val hits = page.hits.orEmpty().map { hit ->
                    ArticleSearchResult(
                        articleId = hit.articleId,
                        perekId = hit.perekId,
                        authorName = hit.authorName.orEmpty(),
                        source = hit.source.orEmpty(),
                        excerpt = hit.excerpt.orEmpty(),
                        searchPhrase = phrase,
                        readingTimeSeconds = hit.readingMetric?.estimatedSeconds?.takeIf { it > 0 },
                    ).apply {
                        title = hit.name.orEmpty()
                        score = (hit.score * ARTICLE_SCORE_SCALE).roundToInt()
                    }
                }
                RemoteSearchOutcome.Hits(hits)
            }
        } catch (_: HttpRequestCancelledException) {
            // Caller cancellation owns no outcome; the live search version owns the surface.
            null
        } catch (ex: Exception) {
            System.err.println("Article search failed: ${ex.message}")
            RemoteSearchOutcome.Unavailable(ARTICLES_FAILURE_MESSAGE)
        }
    }

    /** The reference failure boundary — a request failure degrades to availability copy, never a crash. */
    @Suppress("TooGenericExceptionCaught")
    private fun runTanahpediaSearch(
        executor: TanahpediaSearchExecutor?,
        phrase: String,
        limit: Int,
        isCancelled: () -> Boolean,
    ): RemoteSearchOutcome? {
        if (executor == null) {
            return RemoteSearchOutcome.Unavailable(TANAHPEDIA_FAILURE_MESSAGE)
        }
        return try {
            val hits = executor.search(phrase, limit, isCancelled)
            if (isCancelled()) {
                null
            } else {
                RemoteSearchOutcome.Hits(
                    hits.map { hit ->
                        TanahpediaSearchResult(
                            entryId = hit.id.orEmpty(),
                            uniqueName = hit.uniqueName.orEmpty(),
                            entryTitle = hit.title.orEmpty(),
                            excerpt = hit.excerpt.orEmpty(),
                            searchPhrase = phrase,
                            score = hit.score,
                        )
                    },
                )
            }
        } catch (_: HttpRequestCancelledException) {
            // Caller cancellation owns no outcome; the live search version owns the surface.
            null
        } catch (ex: Exception) {
            System.err.println("Tanahpedia search failed: ${ex.message}")
            RemoteSearchOutcome.Unavailable(TANAHPEDIA_FAILURE_MESSAGE)
        }
    }

    /** Merge implementation whose outcome arrives before the queue post. */
    private class QueuedMerge : SearchRemoteMerge {
        @Volatile
        var outcome: RemoteSearchOutcome? = null

        override fun outcome(): RemoteSearchOutcome? = outcome
    }
}

/**
 * The Tanahpedia entry-search execution edge — a separate seam because the
 * reference routes it through the pedia service's alias resolution rather
 * than a bare operation. Production binds the GraphQL operation; tests bind
 * fakes.
 */
fun interface TanahpediaSearchExecutor {
    /** Runs the bounded entry search — throws on failure, the caller degrades. */
    fun search(phrase: String, limit: Int, isCancelled: () -> Boolean): List<SearchTanahpediaEntriesOperation.Hit>
}
