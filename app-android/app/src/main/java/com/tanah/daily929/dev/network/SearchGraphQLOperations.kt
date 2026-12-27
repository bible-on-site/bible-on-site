package com.tanah.daily929.dev.network

import kotlinx.serialization.Serializable

/** The reference remote-search cancellation budget, applied to the blocking transport. */
private const val SEARCH_TIMEOUT_MILLIS = 8_000

/**
 * Remote article-content search — the exact GraphQL document of the
 * reference `ArticleService.SearchArticlesAsync`, minus the offset/authorId
 * paging inputs the unified search never passes (they stay in the document
 * because the API honors the same defaults).
 */
class SearchArticlesOperation(
    phrase: String,
    limit: Int,
    offset: Int = 0,
    authorId: Int? = null,
) : GraphQLOperation<SearchArticlesOperation.Variables, SearchArticlesOperation.ResponseData> {
    override val operationName = OPERATION_NAME
    override val query = QUERY
    override val timeoutMillis: Int = SEARCH_TIMEOUT_MILLIS
    override val variables = Variables(phrase, limit, offset, authorId)
    override val variablesSerializer = Variables.serializer()
    override val responseDataDeserializer = ResponseData.serializer()

    /** Query variables — phrase, hit budget, and the reference's paging/author-scope inputs. */
    @Serializable
    data class Variables(
        /** The normalized search phrase. */
        val phrase: String,
        /** Hit budget. */
        val limit: Int,
        /** Pagination offset — zero for the unified and author searches' single ranked window. */
        val offset: Int = 0,
        /** Optional author scope applied server-side before ranking/windowing. */
        val authorId: Int? = null,
    )

    /** One ranked article hit of the response. */
    @Serializable
    data class Hit(
        /** Canonical article id. */
        val articleId: Int,
        /** Article display name. */
        val name: String? = null,
        /** Author display name. */
        val authorName: String? = null,
        /** Author id. */
        val authorId: Int = 0,
        /** The perek the article attaches to. */
        val perekId: Int,
        /** Formatted perek label. */
        val source: String? = null,
        /** Article abstract. */
        val abstract: String? = null,
        /** The search excerpt the snippet highlights. */
        val excerpt: String? = null,
        /** Semantic rank — scaled into the local range by the merge. */
        val score: Double = 0.0,
        /** Persisted full-body reading metric, or null when the API batched none. */
        val readingMetric: ReaderReadingMetric? = null,
    )

    /** The search page object. */
    @Serializable
    data class Page(
        /** Total hits the server could serve. */
        val total: Int = 0,
        /** The ranked page rows. */
        val hits: List<Hit>? = null,
    )

    /** Response data of the operation. */
    @Serializable
    data class ResponseData(
        /** The article search page, or null on failure. */
        val searchArticles: Page? = null,
    )

    /** Operation document constants. */
    companion object {
        /** GraphQL operation name. */
        const val OPERATION_NAME = "SearchArticles"

        /** GraphQL document mirroring the reference selection exactly. */
        val QUERY = """
            query SearchArticles(${'$'}phrase: String!, ${'$'}limit: Int, ${'$'}offset: Int, ${'$'}authorId: Int) {
                searchArticles(phrase: ${'$'}phrase, limit: ${'$'}limit, offset: ${'$'}offset, authorId: ${'$'}authorId) {
                    total
                    hits {
                        articleId
                        name
                        authorName
                        authorId
                        perekId
                        source
                        abstract
                        excerpt
                        score
                        readingMetric {
                            wordCount
                            estimatedSeconds
                            wordsPerMinute
                            calcVersion
                            sourceHash
                        }
                    }
                }
            }
        """.trimIndent()
    }
}

/**
 * Remote Tanahpedia encyclopedia-entry search — the exact document of the
 * reference `TanahpediaService.SearchEntriesAsync` without the category
 * filter the unified search never passes.
 */
class SearchTanahpediaEntriesOperation(
    phrase: String,
    limit: Int,
) : GraphQLOperation<SearchTanahpediaEntriesOperation.Variables, SearchTanahpediaEntriesOperation.ResponseData> {
    override val operationName = OPERATION_NAME
    override val query = QUERY
    override val timeoutMillis: Int = SEARCH_TIMEOUT_MILLIS
    override val variables = Variables(phrase, limit)
    override val variablesSerializer = Variables.serializer()
    override val responseDataDeserializer = ResponseData.serializer()

    /** Query variables — phrase and hit budget. */
    @Serializable
    data class Variables(
        /** The normalized search phrase. */
        val phrase: String,
        /** Hit budget. */
        val limit: Int,
    )

    /** One ranked entry hit of the response. */
    @Serializable
    data class Hit(
        /** Canonical entry id. */
        val id: String? = null,
        /** The canonical slug navigation resolves — never the typed alias. */
        val uniqueName: String? = null,
        /** Entry display title. */
        val title: String? = null,
        /** The search excerpt the snippet highlights. */
        val excerpt: String? = null,
        /** Provider rank, carried into the merged ordering as-is. */
        val score: Int = 0,
    )

    /** Response data of the operation. */
    @Serializable
    data class ResponseData(
        /** The ranked entries, or null on failure. */
        val searchTanahpediaEntries: List<Hit>? = null,
    )

    /** Operation document constants. */
    companion object {
        /** GraphQL operation name. */
        const val OPERATION_NAME = "SearchTanahpediaEntries"

        /** GraphQL document mirroring the reference selection exactly. */
        val QUERY = """
            query SearchTanahpediaEntries(${'$'}phrase: String!, ${'$'}limit: Int, ${'$'}categories: [String!]) {
                searchTanahpediaEntries(phrase: ${'$'}phrase, limit: ${'$'}limit, categories: ${'$'}categories) {
                    id
                    uniqueName
                    title
                    excerpt
                    score
                }
            }
        """.trimIndent()
    }
}
