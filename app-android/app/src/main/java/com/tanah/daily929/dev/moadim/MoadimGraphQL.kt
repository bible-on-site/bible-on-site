package com.tanah.daily929.dev.moadim

import com.tanah.daily929.dev.network.GraphQLNoVariables
import com.tanah.daily929.dev.network.GraphQLOperation
import com.tanah.daily929.dev.network.ReaderGraphQLService
import kotlinx.serialization.Serializable

internal class MoadimGraphQL(private val service: ReaderGraphQLService) {
    fun getMoadim(): MoadimCatalogue = GetMoadim().let { service.execute(it.operationName, it) }

    fun getMoed(slug: String): Moed? = GetMoed(slug).let { service.execute(it.operationName, it).moed }
}

internal class GetMoadim : GraphQLOperation<GraphQLNoVariables, MoadimCatalogue> {
    override val operationName = "GetMoadim"
    override val query = "query GetMoadim { moadim { $MOED_FIELDS } }"
    override val variables = GraphQLNoVariables()
    override val variablesSerializer = GraphQLNoVariables.serializer()
    override val responseDataDeserializer = MoadimCatalogue.serializer()
}

internal class GetMoed(slug: String) : GraphQLOperation<GetMoed.Variables, GetMoed.Response> {
    override val operationName = "GetMoed"
    override val query = "query GetMoed(\$slug: String!) { moed(slug: \$slug) { $MOED_FIELDS } }"
    override val variables = Variables(slug)
    override val variablesSerializer = Variables.serializer()
    override val responseDataDeserializer = Response.serializer()

    @Serializable
    data class Variables(val slug: String)

    @Serializable
    data class Response(val moed: Moed?)
}

private val MOED_FIELDS = """
    id slug name summary hebrewMonth dateLabel annualOrder published
    sections {
        id label position
        ranges { id position perekIdStart pasukStart perekIdEnd pasukEnd }
    }
    explicitArticleIds
    articles { id }
""".trimIndent()
