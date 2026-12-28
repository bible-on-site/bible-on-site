package com.tanah.daily929.dev.tanahpedia

import com.tanah.daily929.dev.network.GraphQLNoVariables
import com.tanah.daily929.dev.network.GraphQLOperation
import com.tanah.daily929.dev.network.ReaderGraphQLService
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable

internal class TanahpediaGraphQL(private val service: ReaderGraphQLService) {
    fun categoryCounts(): List<PediaCount> = service.executePedia(
        Operation(
            "TanahpediaCategoryCounts",
            "query TanahpediaCategoryCounts",
            "tanahpediaCategoryCounts { category count }",
            GraphQLNoVariables(), GraphQLNoVariables.serializer(), TanahpediaCategoryCountsData.serializer(),
        ),
    ).tanahpediaCategoryCounts

    fun recentEntries(): List<PediaEntry> = service.executePedia(
        Operation(
            "TanahpediaRecentEntries",
            "query TanahpediaRecentEntries(\$limit: Int)",
            "tanahpediaRecentEntries(limit: \$limit) { id uniqueName title updatedAt }",
            Recent(RECENT_LIMIT), Recent.serializer(), TanahpediaRecentEntriesData.serializer(),
        ),
    ).tanahpediaRecentEntries

    fun todayEntities(month: Int, day: Int): List<PediaEntity> = service.executePedia(
        Operation(
            "TanahpediaTodayEntities",
            "query TanahpediaTodayEntities(\$hebrewMonth: Int!, \$hebrewDay: Int!)",
            "tanahpediaTodayEntities(hebrewMonth: \$hebrewMonth, hebrewDay: \$hebrewDay) { $ENTITY_FIELDS }",
            Today(month, day), Today.serializer(), TanahpediaTodayEntitiesData.serializer(),
        ),
    ).tanahpediaTodayEntities

    fun categoryHomepage(type: String): PediaHomepage? = service.executePedia(
        Operation(
            "TanahpediaCategoryHomepage",
            "query TanahpediaCategoryHomepage(\$entityType: String!)",
            "tanahpediaCategoryHomepage(entityType: \$entityType) { entityType layoutType content }",
            Category(type), Category.serializer(), TanahpediaCategoryHomepageData.serializer(),
        ),
    ).tanahpediaCategoryHomepage

    fun entities(type: String, sub: String?, limit: Int, offset: Int): List<PediaEntity> = service.executePedia(
        Operation(
            "TanahpediaEntities",
            "query TanahpediaEntities(\$entityType: String!, \$sub: String, \$limit: Int!, \$offset: Int!)",
            "tanahpediaEntities(entityType: \$entityType, sub: \$sub, limit: \$limit, offset: \$offset) " +
                "{ $ENTITY_FIELDS }",
            Page(type, sub, limit, offset), Page.serializer(), TanahpediaEntitiesData.serializer(),
        ),
    ).tanahpediaEntities

    fun entry(slug: String): PediaDetail? = service.executePedia(
        Operation(
            "TanahpediaEntry",
            "query TanahpediaEntry(\$uniqueName: String!)",
            "tanahpediaEntry(uniqueName: \$uniqueName) { $DETAIL_FIELDS }",
            Slug(slug), Slug.serializer(), TanahpediaEntryData.serializer(),
        ),
    ).tanahpediaEntry

    fun synonymTargets(name: String): List<PediaSynonym> = service.executePedia(
        Operation(
            "TanahpediaSynonymTargets",
            "query TanahpediaSynonymTargets(\$name: String!)",
            "tanahpediaSynonymTargets(name: \$name) { entryId uniqueName title label }",
            Name(name), Name.serializer(), TanahpediaSynonymTargetsData.serializer(),
        ),
    ).tanahpediaSynonymTargets

    fun personFamily(entityId: String): PediaFamily? = service.executePedia(
        Operation(
            "TanahpediaPersonFamily",
            "query TanahpediaPersonFamily(\$entityId: String!)",
            "tanahpediaPersonFamily(entityId: \$entityId) { $FAMILY_FIELDS }",
            Person(entityId), Person.serializer(), TanahpediaPersonFamilyData.serializer(),
        ),
    ).tanahpediaPersonFamily

    fun placeGeometries(entryId: String?): List<PediaPlaceGeometry> = service.executePedia(
        Operation(
            "TanahpediaPlaceGeometries",
            "query TanahpediaPlaceGeometries(\$entryId: String)",
            "tanahpediaPlaceGeometries(entryId: \$entryId) " +
                "{ placeId placeName modernName lat lng entryUniqueName polygon { type coordinates } }",
            PlaceEntry(entryId), PlaceEntry.serializer(), TanahpediaPlaceGeometryData.serializer(),
        ),
    ).tanahpediaPlaceGeometries

    fun search(phrase: String, limit: Int, categories: List<String>?): List<PediaSearchHit> = service.executePedia(
        Operation(
            "SearchTanahpediaEntries",
            "query SearchTanahpediaEntries(\$phrase: String!, \$limit: Int, \$categories: [String!])",
            "searchTanahpediaEntries(phrase: \$phrase, limit: \$limit, categories: \$categories) " +
                "{ id uniqueName title excerpt score }",
            Search(phrase, limit.coerceIn(1, MAX_RESULTS), categories?.ifEmpty { null }),
            Search.serializer(), SearchTanahpediaEntriesData.serializer(),
        ),
    ).searchTanahpediaEntries

    @Serializable private data class Category(val entityType: String)
    @Serializable private data class Today(val hebrewMonth: Int, val hebrewDay: Int)
    @Serializable private data class Page(val entityType: String, val sub: String?, val limit: Int, val offset: Int)
    @Serializable private data class Slug(val uniqueName: String)
    @Serializable private data class Name(val name: String)
    @Serializable private data class Person(val entityId: String)
    @Serializable private data class PlaceEntry(val entryId: String?)
    @Serializable private data class Search(val phrase: String, val limit: Int, val categories: List<String>?)
    @Serializable private data class Recent(val limit: Int)

    @Serializable
    private data class TanahpediaCategoryCountsData(val tanahpediaCategoryCounts: List<PediaCount>)

    @Serializable
    private data class TanahpediaRecentEntriesData(val tanahpediaRecentEntries: List<PediaEntry>)

    @Serializable
    private data class TanahpediaTodayEntitiesData(val tanahpediaTodayEntities: List<PediaEntity>)

    @Serializable
    private data class TanahpediaCategoryHomepageData(val tanahpediaCategoryHomepage: PediaHomepage?)

    @Serializable
    private data class TanahpediaEntitiesData(val tanahpediaEntities: List<PediaEntity>)

    @Serializable
    private data class TanahpediaEntryData(val tanahpediaEntry: PediaDetail?)

    @Serializable
    private data class TanahpediaSynonymTargetsData(val tanahpediaSynonymTargets: List<PediaSynonym>)

    @Serializable
    private data class TanahpediaPersonFamilyData(val tanahpediaPersonFamily: PediaFamily?)

    @Serializable
    private data class TanahpediaPlaceGeometryData(val tanahpediaPlaceGeometries: List<PediaPlaceGeometry>)

    @Serializable
    private data class SearchTanahpediaEntriesData(val searchTanahpediaEntries: List<PediaSearchHit>)

    private companion object {
        const val RECENT_LIMIT = 8
        const val MAX_RESULTS = 50
    }
}

private class Operation<V, D>(
    override val operationName: String,
    declaration: String,
    selection: String,
    override val variables: V,
    override val variablesSerializer: KSerializer<V>,
    override val responseDataDeserializer: KSerializer<D>,
) : GraphQLOperation<V, D> {
    override val query = "$declaration { $selection }"
}

private fun <V, D> ReaderGraphQLService.executePedia(operation: Operation<V, D>): D =
    execute(DIAGNOSTIC_WORD_BOUNDARY.replace(operation.operationName, "$1-$2").lowercase(), operation)

private val DIAGNOSTIC_WORD_BOUNDARY = Regex("([a-z])([A-Z])")

private const val ENTITY_FIELDS = "entityId entityType entityName linkedEntries { id uniqueName title }"
private const val IMAGE_FIELDS = """
    id ownerKind ownerId sortOrder isPrimary
    image { imageId url width height altText caption creator creditLine sourceName sourceUrl
            licenseName licenseUrl isPublicDomain modifications }
"""
private const val DETAIL_FIELDS = """
    id uniqueName title content updatedAt
    entities { id entityId entityType entityName }
    occurrences { perekId pasukNumber segmentStart segmentEnd }
    readingMetric { wordCount estimatedSeconds wordsPerMinute calcVersion sourceHash }
    progressUnits { key wordCount cumulativeWords }
    images { $IMAGE_FIELDS }
    entityImages { $IMAGE_FIELDS }
"""
private const val RELATIVE_FIELDS = "displayName entryUniqueName"
private const val FAMILY_FIELDS = """
    focalDisplayName
    parents { related { $RELATIVE_FIELDS } sourceCitation }
    children { related { $RELATIVE_FIELDS } sourceCitation }
    spouses { related { $RELATIVE_FIELDS } sourceCitation }
    siblings { $RELATIVE_FIELDS }
"""
