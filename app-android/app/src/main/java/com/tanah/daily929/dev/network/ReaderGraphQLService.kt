package com.tanah.daily929.dev.network

import com.tanah.daily929.dev.diagnostics.DiagnosticEvent
import com.tanah.daily929.dev.diagnostics.DiagnosticLogger
import com.tanah.daily929.dev.diagnostics.DiagnosticSeverity
import java.io.IOException

/**
 * Feature-facing typed reader GraphQL boundary.
 *
 * The service composes the first reader milestone operations with structured
 * diagnostics while preserving the MAUI caller-owned degradation policy:
 * every failure is classified and logged once without server messages,
 * response bodies, endpoints, variables, or user content, then rethrown
 * unchanged. Reachability and HTTP-status outcomes are warnings because the
 * caller owns fallback policy; invalid GraphQL response contracts are errors.
 * Transport remains blocking, so callers must schedule execution off the main
 * thread.
 */
class ReaderGraphQLService(
    private val operationClient: GraphQLOperationClient,
    private val diagnosticLogger: DiagnosticLogger = DiagnosticLogger.NO_OP,
) {
    private var articleRevisionUnsupported = false

    /** Fetches the durable starter input revision, or null when the pre-revision API cannot provide one. */
    fun getStarterRevision(): String? = execute(
        action = ACTION_GET_STARTER_REVISION,
        operation = GetStarterRevisionOperation(),
    ).starterRevision

    /** Fetches the complete typed starter snapshot. */
    fun getStarter(): GetStarterOperation.StarterSnapshot = execute(
        action = ACTION_GET_STARTER,
        operation = GetStarterOperation(),
    ).starter

    /** Fetches server-fresh article headers for [perekId]. */
    fun getArticlesByPerekId(perekId: Int): List<ArticlesByPerekIdOperation.ArticleSummary> = execute(
        action = ACTION_ARTICLES_BY_PEREK_ID,
        operation = ArticlesByPerekIdOperation(perekId),
    ).articlesByPerekId

    /** Fetches one full article by [id], or null when the API has no such article. */
    @Synchronized
    fun getArticleById(id: Int): ArticleByIdOperation.ArticleDetail? {
        val includeRevision = !articleRevisionUnsupported
        return try {
            execute(ACTION_ARTICLE_BY_ID, ArticleByIdOperation(id, includeRevision)).articleById
        } catch (error: GraphQLOperationException.GraphQLErrors) {
            if (!includeRevision || !error.errors.all { UNKNOWN_REVISION.containsMatchIn(it.message) }) {
                throw error
            }
            articleRevisionUnsupported = true
            execute(ACTION_ARTICLE_BY_ID, ArticleByIdOperation(id, includeRevision = false)).articleById
        }
    }

    /** Fetches active dedications applicable to [context]. */
    fun getDedications(context: DedicationContextInput): List<DedicationsOperation.Dedication> = execute(
        action = ACTION_DEDICATIONS,
        operation = DedicationsOperation(context),
    ).dedications

    /** Runs the remote article-content search — the page, or null when the API served no data payload. */
    fun searchArticles(
        phrase: String,
        limit: Int,
        isCancelled: () -> Boolean = { false },
    ): SearchArticlesOperation.Page? = execute(
        action = ACTION_SEARCH_ARTICLES,
        operation = SearchArticlesOperation(phrase, limit),
        isCancelled = isCancelled,
    ).searchArticles

    /** Runs the remote Tanahpedia entry search — ranked entries, empty when the API served none. */
    fun searchTanahpediaEntries(
        phrase: String,
        limit: Int,
        isCancelled: () -> Boolean = { false },
    ): List<SearchTanahpediaEntriesOperation.Hit> = execute(
        action = ACTION_SEARCH_TANAHPEDIA,
        operation = SearchTanahpediaEntriesOperation(phrase, limit),
        isCancelled = isCancelled,
    ).searchTanahpediaEntries.orEmpty()

    internal fun <Variables, ResponseData> execute(
        action: String,
        operation: GraphQLOperation<Variables, ResponseData>,
        isCancelled: () -> Boolean = { false },
    ): ResponseData {
        try {
            return operationClient.execute(operation, isCancelled)
        } catch (error: IOException) {
            if (error !is HttpRequestCancelledException) {
                logFailure(action, DETAIL_TRANSPORT_IO, DiagnosticSeverity.WARNING, error)
            }
            throw error
        } catch (error: GraphQLOperationException) {
            logFailure(action, detailFor(error), severityFor(error), error)
            throw error
        }
    }

    private fun logFailure(
        action: String,
        detail: String,
        severity: DiagnosticSeverity,
        error: Exception,
    ) {
        diagnosticLogger.log(
            DiagnosticEvent.forException(
                severity = severity,
                component = COMPONENT,
                action = action,
                detail = detail,
                exception = error,
            ),
        )
    }

    private fun detailFor(error: GraphQLOperationException): String = when (error) {
        is GraphQLOperationException.HttpStatus -> DETAIL_HTTP_STATUS
        is GraphQLOperationException.GraphQLErrors -> DETAIL_GRAPHQL_ERRORS
        is GraphQLOperationException.MissingData -> DETAIL_MISSING_DATA
        is GraphQLOperationException.MalformedResponse -> DETAIL_MALFORMED_RESPONSE
    }

    private fun severityFor(error: GraphQLOperationException): DiagnosticSeverity = when (error) {
        is GraphQLOperationException.HttpStatus -> DiagnosticSeverity.WARNING
        is GraphQLOperationException.GraphQLErrors -> DiagnosticSeverity.ERROR
        is GraphQLOperationException.MissingData -> DiagnosticSeverity.ERROR
        is GraphQLOperationException.MalformedResponse -> DiagnosticSeverity.ERROR
    }

    private companion object {
        private val UNKNOWN_REVISION = Regex(
            """(?:unknown field|cannot query field)\s+['"]?revision\b""",
            RegexOption.IGNORE_CASE,
        )
        private const val COMPONENT = "reader-graphql"
        private const val ACTION_GET_STARTER_REVISION = "get-starter-revision"
        private const val ACTION_GET_STARTER = "get-starter"
        private const val ACTION_ARTICLES_BY_PEREK_ID = "articles-by-perek-id"
        private const val ACTION_ARTICLE_BY_ID = "article-by-id"
        private const val ACTION_DEDICATIONS = "dedications"
        private const val ACTION_SEARCH_ARTICLES = "search-articles"
        private const val ACTION_SEARCH_TANAHPEDIA = "search-tanahpedia-entries"
        private const val DETAIL_TRANSPORT_IO = "transport-io"
        private const val DETAIL_HTTP_STATUS = "http-status"
        private const val DETAIL_GRAPHQL_ERRORS = "graphql-errors"
        private const val DETAIL_MISSING_DATA = "missing-data"
        private const val DETAIL_MALFORMED_RESPONSE = "malformed-response"
    }
}
