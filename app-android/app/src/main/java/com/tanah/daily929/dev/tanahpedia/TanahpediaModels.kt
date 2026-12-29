package com.tanah.daily929.dev.tanahpedia

import com.tanah.daily929.dev.calendar.LearningDateResolver
import com.tanah.daily929.dev.reader.perushim.ContentLinkClassifier
import com.tanah.daily929.dev.reader.perushim.ContentLinkTarget
import java.net.URI
import java.util.TimeZone
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

@Serializable
internal data class PediaCount(val category: String, val count: Int)

@Serializable
internal data class PediaEntry(val id: String, val uniqueName: String, val title: String, val updatedAt: String? = null)

@Serializable
internal data class PediaEntity(
    val entityId: String,
    val entityType: String,
    val entityName: String,
    val linkedEntries: List<PediaEntry> = emptyList(),
)

@Serializable
internal data class PediaHomepage(val entityType: String, val layoutType: String, val content: String?)

@Serializable
internal data class PediaPlaceGeometry(
    val placeId: String,
    val placeName: String,
    val modernName: String? = null,
    val lat: Double? = null,
    val lng: Double? = null,
    val entryUniqueName: String? = null,
    val polygon: PediaGeoJson? = null,
)

@Serializable
internal data class PediaGeoJson(val type: String, val coordinates: JsonElement)

@Serializable
internal data class PediaOccurrence(
    val perekId: Int,
    val pasukNumber: Int,
    val segmentStart: Int?,
    val segmentEnd: Int?,
)

@Serializable
internal data class PediaMetric(
    val wordCount: Int?,
    val estimatedSeconds: Int?,
    val wordsPerMinute: Int,
    val calcVersion: Int,
    val sourceHash: String? = null,
)

@Serializable
internal data class PediaProgressUnit(val key: String, val wordCount: Int, val cumulativeWords: Int)

@Serializable
internal data class PediaImageLink(
    val id: String,
    val ownerKind: String,
    val ownerId: String,
    val sortOrder: Int,
    val isPrimary: Boolean,
    val image: PediaImage,
)

@Serializable
internal data class PediaImage(
    val imageId: String,
    val url: String,
    val width: Int? = null,
    val height: Int? = null,
    val altText: String? = null,
    val caption: String? = null,
    val creator: String? = null,
    val creditLine: String? = null,
    val sourceName: String? = null,
    val sourceUrl: String? = null,
    val licenseName: String? = null,
    val licenseUrl: String? = null,
    val isPublicDomain: Boolean,
    val modifications: String? = null,
)

@Serializable
internal data class PediaDetail(
    val id: String,
    val uniqueName: String,
    val title: String,
    val content: String?,
    val updatedAt: String? = null,
    val entities: List<PediaEntity>,
    val occurrences: List<PediaOccurrence>,
    val readingMetric: PediaMetric?,
    val progressUnits: List<PediaProgressUnit>,
    val images: List<PediaImageLink>,
    val entityImages: List<PediaImageLink>,
) {
    /** Entry-scope links first, then entity links, with an explicitly cross-linked asset shown once. */
    val orderedImages get() = (images + entityImages).distinctBy { it.image.imageId }
}

@Serializable
internal data class PediaSynonym(val entryId: String, val uniqueName: String, val title: String, val label: String?)

@Serializable
internal data class PediaSearchHit(
    val id: String, val uniqueName: String, val title: String, val excerpt: String?, val score: Int,
)

@Serializable
internal data class PediaFamily(
    val focalDisplayName: String,
    val parents: List<PediaFamilyEdge>,
    val children: List<PediaFamilyEdge>,
    val spouses: List<PediaFamilyEdge>,
    val siblings: List<PediaRelative>,
)

@Serializable
internal data class PediaFamilyEdge(val related: PediaRelative, val sourceCitation: String?)

@Serializable
internal data class PediaRelative(val displayName: String, val entryUniqueName: String?)

internal fun mergePediaPage(existing: List<PediaEntity>, next: List<PediaEntity>) =
    (existing + next).distinctBy { it.entityId }

private val jerusalem = TimeZone.getTimeZone(LearningDateResolver.JERUSALEM_TIMEZONE_ID)

internal fun pediaDate(utcMillis: Long) = LearningDateResolver.learningHebrewDate(utcMillis) {
    jerusalem.getOffset(it).toLong()
}

private const val MAX_SLUG_LENGTH = 191

internal fun validPediaSlug(slug: String): Boolean =
    slug.length in 1..MAX_SLUG_LENGTH && slug.none { it.isISOControl() || it in "/\\?#" } && slug.isNotBlank()

internal fun pediaSlug(href: String): String? {
    val link = ContentLinkClassifier.classify(href) as? ContentLinkTarget.PediaEntry ?: return null
    return runCatching { URI(link.href).path.removePrefix("/pedia/").takeIf(::validPediaSlug) }.getOrNull()
}
