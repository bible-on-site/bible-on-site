package com.tanah.daily929.dev.network

import kotlinx.serialization.Serializable

internal class SearchArticlesOperation(
    phrase: String,
    limit: Int,
    offset: Int,
) : GraphQLOperation<SearchArticlesOperation.Variables, SearchArticlesOperation.ResponseData> {
    override val operationName = "SearchArticles"
    override val query = QUERY
    override val variables = Variables(phrase, limit, offset)
    override val variablesSerializer = Variables.serializer()
    override val responseDataDeserializer = ResponseData.serializer()

    @Serializable
    data class Variables(val phrase: String, val limit: Int, val offset: Int)

    @Serializable
    data class ResponseData(val searchArticles: Page)

    @Serializable
    data class Page(val total: Int, val hits: List<Hit>)

    @Serializable
    data class Hit(
        val articleId: Int,
        val perekId: Int,
        val name: String,
        val authorName: String?,
        val source: String?,
        val excerpt: String,
        val score: Double,
        val semanticScore: Double,
        val lexicalScore: Double,
        val readingMetric: ReaderReadingMetric?,
    )

    private companion object {
        val QUERY = """
            query SearchArticles(${'$'}phrase: String!, ${'$'}limit: Int, ${'$'}offset: Int) {
                searchArticles(phrase: ${'$'}phrase, limit: ${'$'}limit, offset: ${'$'}offset) {
                    total
                    hits {
                        articleId
                        perekId
                        name
                        authorName
                        source
                        excerpt
                        score
                        semanticScore
                        lexicalScore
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
