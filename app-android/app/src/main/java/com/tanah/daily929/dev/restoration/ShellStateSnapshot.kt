package com.tanah.daily929.dev.restoration

import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.shell.ReaderInteractionRestore
import com.tanah.daily929.dev.tanahpedia.TanahpediaTaxonomy
import com.tanah.daily929.dev.tanahpedia.validPediaSlug
import java.net.URLDecoder
import java.net.URLEncoder

/** Validated shell navigation and transient-surface state restored as one atomic snapshot. */
data class ShellNavigationSnapshot(
    val routes: List<ShellRoute>,
    val indexPickerVisible: Boolean,
    val exitPromptVisible: Boolean,
    val readerArticlesOpen: Boolean,
) {
    internal fun restoreReaderInteraction(payload: String?): ReaderInteractionRestore? =
        if (routes.lastOrNull() is ShellRoute.PerekReader) ReaderInteractionRestore.deserialize(payload)
        else null
}

/** Codec of the transient-surface control entry embedded in the navigation payload. */
private object TransientVisibilityCodec {
    fun serialize(
        indexPickerVisible: Boolean,
        exitPromptVisible: Boolean,
        readerArticlesOpen: Boolean,
    ): String = listOf(
        ENTRY_NAME,
        bit(indexPickerVisible),
        bit(exitPromptVisible),
        bit(readerArticlesOpen),
    ).joinToString(FIELD_SEPARATOR)

    fun deserialize(entry: String?, includesReaderArticles: Boolean): TransientVisibility? {
        val expectedFieldCount = if (includesReaderArticles) CURRENT_FIELD_COUNT else LEGACY_FIELD_COUNT
        val fields = entry?.split(FIELD_SEPARATOR)
            ?.takeIf { it.size == expectedFieldCount }
        val indexPickerVisible = fields?.getOrNull(1)?.let { parseBit(it) }
        val exitPromptVisible = fields?.getOrNull(2)?.let { parseBit(it) }
        val readerArticlesOpen = if (includesReaderArticles) {
            fields?.getOrNull(3)?.let { parseBit(it) }
        } else {
            false
        }
        return when {
            fields == null || fields[0] != ENTRY_NAME -> null
            indexPickerVisible == null || exitPromptVisible == null || readerArticlesOpen == null -> null
            indexPickerVisible && exitPromptVisible -> null
            else -> TransientVisibility(indexPickerVisible, exitPromptVisible, readerArticlesOpen)
        }
    }

    private fun bit(value: Boolean): String = if (value) "1" else "0"

    private fun parseBit(value: String): Boolean? = when (value) {
        "0" -> false
        "1" -> true
        else -> null
    }

    data class TransientVisibility(
        val indexPickerVisible: Boolean,
        val exitPromptVisible: Boolean,
        val readerArticlesOpen: Boolean,
    )

    private const val ENTRY_NAME = "transient"
    private const val LEGACY_FIELD_COUNT = 3
    private const val CURRENT_FIELD_COUNT = 4
}

/**
 * Versioned serialization of the shell navigation stack for Android process
 * death and recreation. The contract mirrors the cross-platform restoration
 * discipline: a versioned schema with bounded depth, validated targets, and
 * atomic discard — corrupt or semantically invalid snapshots restore nothing
 * rather than partially applying.
 */
object ShellStateSnapshot {
    /** Current snapshot schema version — bump when the shape changes; unsupported versions discard. */
    const val SCHEMA_VERSION = 6

    /** Deepest restorable stack — the reference never grows unbounded either. */
    const val MAX_DEPTH = 16

    private const val LEGACY_SCHEMA_VERSION = 2
    private const val ARTICLE_STATE_SCHEMA_VERSION = 3
    private const val INTRA_PASUK_SCHEMA_VERSION = 4
    private const val PARASHA_TARGET_SCHEMA_VERSION = 5
    private const val ENTRY_SEPARATOR = ";"
    private const val VERSION_PREFIX = "v$SCHEMA_VERSION$ENTRY_SEPARATOR"

    /**
     * Serializes the stack (root first) together with transient shell-surface
     * visibility. The home root is implicit and not written — restoration
     * always rebuilds it, so a bare root contributes no route entries.
     */
    fun serialize(
        stack: List<ShellRoute>,
        indexPickerVisible: Boolean = false,
        exitPromptVisible: Boolean = false,
        readerArticlesOpen: Boolean = false,
    ): String {
        val entries = stack.filter { it !is ShellRoute.Home }.map(::serializeRouteEntry)
        val transientEntry = TransientVisibilityCodec.serialize(
            indexPickerVisible,
            exitPromptVisible,
            readerArticlesOpen,
        )
        val routePayload = entries.joinToString(ENTRY_SEPARATOR)
        return VERSION_PREFIX + transientEntry +
            if (routePayload.isEmpty()) "" else ENTRY_SEPARATOR + routePayload
    }

    private fun serializeRouteEntry(route: ShellRoute): String = when (route) {
        is ShellRoute.Home -> error("home is filtered above")
        is ShellRoute.HomeSearch -> route.routeName
        is ShellRoute.Scaffold -> route.routeName
        is ShellRoute.TanahpediaCategory -> listOf(route.routeName, route.entityType, route.sub.orEmpty())
            .joinToString(FIELD_SEPARATOR)
        is ShellRoute.TanahpediaEntry -> listOf(
            route.routeName, URLEncoder.encode(route.uniqueName, TEXT_ENCODING),
        ).joinToString(FIELD_SEPARATOR)
        is ShellRoute.ParashaReader -> listOf(route.routeName, route.unitId, route.perekId)
            .joinToString(FIELD_SEPARATOR) { it?.toString().orEmpty() }
        is ShellRoute.TiqqunOccasionReader -> listOf(route.routeName, route.slug).joinToString(FIELD_SEPARATOR)
        is ShellRoute.ArticleList -> listOf(route.routeName, route.perekId, route.authorId)
            .joinToString(FIELD_SEPARATOR) { it?.toString().orEmpty() }
        is ShellRoute.ArticleDetail -> listOf(
            route.routeName,
            route.perekId.toString(),
            route.articleId.toString(),
            URLEncoder.encode(route.searchExcerpt.orEmpty(), TEXT_ENCODING),
            URLEncoder.encode(route.searchPhrase.orEmpty(), TEXT_ENCODING),
        ).joinToString(FIELD_SEPARATOR)
        is ShellRoute.MoedDetail -> listOf(route.routeName, route.slug).joinToString(FIELD_SEPARATOR)
        is ShellRoute.PerekReader -> serializePerekReader(route)
    }

    private fun serializePerekReader(route: ShellRoute.PerekReader): String = buildList {
        add(route.routeName)
        add(route.perekId?.toString().orEmpty())
        add(route.pasukNumber?.toString().orEmpty())
        add(route.articleId?.toString().orEmpty())
        add(route.pasukAnchorFractionMilli?.toString().orEmpty())
        add(route.pasukAnchorCopyIndex?.toString().orEmpty())
        if (route.segmentStart != null || route.segmentEnd != null) {
            add(route.segmentStart?.toString().orEmpty())
            add(route.segmentEnd?.toString().orEmpty())
        }
    }.joinToString(FIELD_SEPARATOR)

    /**
     * Validates and restores a snapshot. Returns null — discarding routes and
     * transient surfaces atomically — for an unsupported version, malformed flags,
     * mutually impossible visibility, article state without its owning reader,
     * over-deep stacks, unknown routes, or out-of-range/inconsistent reader
     * parameters. Schemas v2 through v5 remain accepted: v2 restores with reader
     * articles closed, v2/v3 restore without intra-pasuk progression, v4
     * uses the explicit-unit-only parasha route shape, and v5 predates special-day
     * tiqqun routes but otherwise uses the current route shapes.
     */
    fun deserialize(payload: String?): ShellNavigationSnapshot? {
        val separator = payload?.indexOf(ENTRY_SEPARATOR)?.takeIf { it >= 0 } ?: return null
        val versionToken = payload.substring(0, separator)
        val schemaVersion = when (versionToken) {
            "v$LEGACY_SCHEMA_VERSION" -> LEGACY_SCHEMA_VERSION
            "v$ARTICLE_STATE_SCHEMA_VERSION" -> ARTICLE_STATE_SCHEMA_VERSION
            "v$INTRA_PASUK_SCHEMA_VERSION" -> INTRA_PASUK_SCHEMA_VERSION
            "v$PARASHA_TARGET_SCHEMA_VERSION" -> PARASHA_TARGET_SCHEMA_VERSION
            "v$SCHEMA_VERSION" -> SCHEMA_VERSION
            else -> null
        }
        return schemaVersion?.let { deserializeEntries(payload.substring(separator + 1), it) }
    }

    private fun deserializeEntries(body: String, schemaVersion: Int): ShellNavigationSnapshot? {
        val entries = body.split(ENTRY_SEPARATOR)
        val includesReaderArticles = schemaVersion >= ARTICLE_STATE_SCHEMA_VERSION
        val visibility = TransientVisibilityCodec.deserialize(entries.firstOrNull(), includesReaderArticles)
        val routeEntries = entries.drop(1)
        val routes = visibility?.let {
            if (routeEntries.size <= MAX_DEPTH) parseAll(routeEntries, schemaVersion) else null
        }
        val validArticleOwner = visibility?.readerArticlesOpen != true ||
            routes?.any { it is ShellRoute.PerekReader } == true
        return if (visibility != null && routes != null && validArticleOwner) {
            ShellNavigationSnapshot(
                routes = routes,
                indexPickerVisible = visibility.indexPickerVisible,
                exitPromptVisible = visibility.exitPromptVisible,
                readerArticlesOpen = visibility.readerArticlesOpen,
            )
        } else {
            null
        }
    }

    /** Parses every entry, discarding the whole snapshot atomically when any one is invalid. */
    private fun parseAll(entries: List<String>, schemaVersion: Int): List<ShellRoute>? {
        val routes = entries.map { parseEntry(it, schemaVersion) }
        return if (routes.any { it == null }) null else routes.filterNotNull()
    }

    private fun parseEntry(entry: String, schemaVersion: Int): ShellRoute? {
        val scaffold = ShellRoute.ScaffoldDestination.entries.firstOrNull { it.routeName == entry }
        return when {
            entry == ShellRoute.HomeSearch.routeName -> ShellRoute.HomeSearch
            scaffold != null -> ShellRoute.Scaffold(scaffold)
            entry.startsWith("${ShellRoute.ParashaReader.ROUTE_NAME}$FIELD_SEPARATOR") ->
                parseParashaEntry(entry, schemaVersion)
            entry.substringBefore(FIELD_SEPARATOR) == ShellRoute.MoedDetail.ROUTE_NAME ->
                entry.substringAfter(FIELD_SEPARATOR, "").takeIf { ShellRoute.MoedDetail.isValidSlug(it) }
                    ?.let { ShellRoute.MoedDetail(it) }
            entry.substringBefore(FIELD_SEPARATOR) == ShellRoute.TiqqunOccasionReader.ROUTE_NAME ->
                entry.substringAfter(FIELD_SEPARATOR, "").takeIf { ShellRoute.TiqqunOccasionReader.isValidSlug(it) }
                    ?.let { ShellRoute.TiqqunOccasionReader(it) }
            else -> parsePediaEntry(entry) ?: parseArticleEntry(entry)
                ?: ReaderEntrySnapshotCodec.parse(
                    entry,
                    progressionSchema = schemaVersion >= INTRA_PASUK_SCHEMA_VERSION,
                )
        }
    }

    /**
     * Serializes a deep link that still owes delivery across process death.
     * Kept separate from the stack snapshot: a delivered link belongs only to
     * its reader route, while an undelivered one must survive restoration.
     */
    fun serializePendingTarget(target: AppLink.Target): String = PENDING_LINK_PREFIX + listOf(
        target.perekId.toString(),
        target.articleId?.toString().orEmpty(),
        target.pasukNumber?.toString().orEmpty(),
    ).joinToString(FIELD_SEPARATOR)

    /** Validates and restores a pending deep link, discarding malformed payloads. */
    fun deserializePendingTarget(payload: String?): AppLink.Target? {
        val fields = payload
            ?.takeIf { it.startsWith(PENDING_LINK_PREFIX) }
            ?.removePrefix(PENDING_LINK_PREFIX)
            ?.split(FIELD_SEPARATOR)
            ?.takeIf { it.size == PENDING_LINK_FIELD_COUNT }
            ?: return null
        return parsePendingTargetFields(fields)
    }

    private fun parsePendingTargetFields(fields: List<String>): AppLink.Target? {
        val perekId = fields[0].toIntOrNull() ?: INVALID_OPTIONAL_FIELD
        val articleId = if (fields[1].isEmpty()) null else fields[1].toIntOrNull() ?: INVALID_OPTIONAL_FIELD
        val pasukNumber = if (fields[2].isEmpty()) null else fields[2].toIntOrNull() ?: INVALID_OPTIONAL_FIELD
        val validPerek = perekId in 1..AppLink.LAST_PEREK_ID
        val validArticle = articleId == null || articleId > 0
        val validPasuk = pasukNumber == null || pasukNumber > 0
        val validShape = articleId == null || pasukNumber == null
        val validTarget = validPerek && validArticle && validPasuk && validShape
        return if (validTarget) {
            AppLink.Target(perekId = perekId, articleId = articleId, pasukNumber = pasukNumber)
        } else {
            null
        }
    }

    private const val PENDING_LINK_PREFIX = "linkv1$ENTRY_SEPARATOR"
    private const val PENDING_LINK_FIELD_COUNT = 3
}

/** Version-aware reader-route entry codec. Legacy field layouts remain readable; only the current schema is written. */
private object ReaderEntrySnapshotCodec {
    /** Parses a reader entry in either the current or legacy schema shape. */
    fun parse(entry: String, progressionSchema: Boolean): ShellRoute? {
        val fields = entry.split(FIELD_SEPARATOR)
        val kind = if (validShape(fields.size, progressionSchema)) {
            ShellRoute.PerekReader.Kind.entries.firstOrNull { it.routeName == fields[0] }
        } else {
            null
        }
        return kind?.let { buildRoute(it, parseFields(fields, progressionSchema)) }
    }

    private fun validShape(fieldCount: Int, progressionSchema: Boolean): Boolean = if (progressionSchema) {
        fieldCount == READER_FIELD_COUNT || fieldCount == SEGMENT_READER_FIELD_COUNT
    } else {
        fieldCount == LEGACY_READER_FIELD_COUNT || fieldCount == LEGACY_SEGMENT_READER_FIELD_COUNT
    }

    private fun parseFields(fields: List<String>, progressionSchema: Boolean): ParsedReaderEntry {
        val segmentStartField = if (progressionSchema) SEGMENT_START_FIELD else LEGACY_SEGMENT_START_FIELD
        val segmentEndField = if (progressionSchema) SEGMENT_END_FIELD else LEGACY_SEGMENT_END_FIELD
        return ParsedReaderEntry(
            perekId = optionalInt(fields[PEREK_FIELD]),
            pasuk = optionalInt(fields[PASUK_FIELD]),
            article = optionalInt(fields[ARTICLE_FIELD]),
            fraction = if (progressionSchema) optionalInt(fields[FRACTION_FIELD]) else null,
            copyIndex = if (progressionSchema) optionalInt(fields[COPY_FIELD]) else null,
            segmentStart = fields.getOrNull(segmentStartField)?.toIntOrNull(),
            segmentEnd = fields.getOrNull(segmentEndField)?.toIntOrNull(),
        )
    }

    private fun buildRoute(kind: ShellRoute.PerekReader.Kind, fields: ParsedReaderEntry): ShellRoute? =
        if (validTarget(fields) && validFraction(fields) && validCopy(fields)) {
            ShellRoute.PerekReader(
                kind = kind,
                perekId = fields.perekId,
                pasukNumber = fields.pasuk,
                articleId = fields.article,
                segmentStart = fields.segmentStart,
                segmentEnd = fields.segmentEnd,
                pasukAnchorFractionMilli = fields.fraction,
                pasukAnchorCopyIndex = fields.copyIndex,
            )
        } else {
            null
        }

    private fun optionalInt(raw: String): Int? = raw.takeIf(String::isNotEmpty)
        ?.let { it.toIntOrNull() ?: INVALID_OPTIONAL_FIELD }

    private fun validTarget(fields: ParsedReaderEntry): Boolean {
        val validPerek = fields.perekId == null || fields.perekId in 1..AppLink.LAST_PEREK_ID
        val validPasuk = fields.pasuk == null || fields.pasuk >= 1
        val validArticle = fields.article == null || fields.article >= 1
        return validPerek && validPasuk && validArticle
    }

    private fun validFraction(fields: ParsedReaderEntry): Boolean = fields.fraction == null ||
        (fields.fraction in 0 until INTRA_PASUK_FRACTION_SCALE && fields.pasuk != null)

    private fun validCopy(fields: ParsedReaderEntry): Boolean = fields.copyIndex == null ||
        (fields.copyIndex >= 0 && fields.fraction != null && fields.pasuk != null)

    private data class ParsedReaderEntry(
        val perekId: Int?,
        val pasuk: Int?,
        val article: Int?,
        val fraction: Int?,
        val copyIndex: Int?,
        val segmentStart: Int?,
        val segmentEnd: Int?,
    )

    private const val PEREK_FIELD = 1
    private const val PASUK_FIELD = 2
    private const val ARTICLE_FIELD = 3
    private const val LEGACY_READER_FIELD_COUNT = 4
    private const val LEGACY_SEGMENT_START_FIELD = LEGACY_READER_FIELD_COUNT
    private const val LEGACY_SEGMENT_END_FIELD = LEGACY_READER_FIELD_COUNT + 1
    private const val LEGACY_SEGMENT_READER_FIELD_COUNT = 6
    private const val FRACTION_FIELD = 4
    private const val COPY_FIELD = 5
    private const val READER_FIELD_COUNT = 6
    private const val SEGMENT_START_FIELD = READER_FIELD_COUNT
    private const val SEGMENT_END_FIELD = READER_FIELD_COUNT + 1
    private const val SEGMENT_READER_FIELD_COUNT = 8
    private const val INTRA_PASUK_FRACTION_SCALE = 1000
}

private fun parsePediaEntry(entry: String): ShellRoute? {
    val fields = entry.split(FIELD_SEPARATOR)
    return when {
        fields.size == PEDIA_CATEGORY_FIELD_COUNT && fields[0] == "tanahpediaCategory" -> {
            val sub = fields[2].ifEmpty { null }
            fields[1].takeIf { TanahpediaTaxonomy.validRoute(it, sub) }
                ?.let { ShellRoute.TanahpediaCategory(it, sub) }
        }
        fields.size == 2 && fields[0] == "tanahpediaEntry" ->
            runCatching { URLDecoder.decode(fields[1], TEXT_ENCODING) }.getOrNull()
                ?.takeIf(::validPediaSlug)?.let { ShellRoute.TanahpediaEntry(it) }
        else -> null
    }
}

private fun parseArticleEntry(entry: String): ShellRoute? {
    val fields = entry.split(FIELD_SEPARATOR)
    val perek = fields.getOrNull(1)?.toIntOrNull()?.takeIf { it in 1..AppLink.LAST_PEREK_ID }
    val id = fields.getOrNull(2)?.toIntOrNull()?.takeIf { it > 0 }
    return when {
        fields.first() == "articles" && fields.size == ARTICLE_LIST_FIELDS &&
            (fields[1].isEmpty() || perek != null) && (fields[2].isEmpty() || id != null) ->
            ShellRoute.ArticleList(perekId = perek, authorId = id)
        fields.first() == "articleDetail" && fields.size == ARTICLE_DETAIL_FIELDS &&
            perek != null && id != null -> try {
            fun decode(index: Int) = URLDecoder.decode(fields[index], TEXT_ENCODING).ifEmpty { null }
            ShellRoute.ArticleDetail(id, perek, decode(SEARCH_EXCERPT_FIELD), decode(SEARCH_PHRASE_FIELD))
        } catch (_: IllegalArgumentException) {
            null
        }
        else -> null
    }
}

private fun parseParashaEntry(entry: String, schemaVersion: Int): ShellRoute? {
    val fields = entry.split(FIELD_SEPARATOR)
    val targeted = schemaVersion >= PARASHA_TARGET_SCHEMA_VERSION
    if (fields.size != if (targeted) PARASHA_TARGET_FIELDS else PARASHA_LEGACY_FIELDS) return null
    val unitId = optionalParashaId(fields[1])
    val perekId = if (targeted) optionalParashaId(fields[2]) else null
    return if (validParashaUnit(unitId, targeted) && validParashaPerek(perekId) && validParashaShape(unitId, perekId)) {
        ShellRoute.ParashaReader(unitId?.takeIf { it != INVALID_OPTIONAL_FIELD }, perekId)
    } else {
        null
    }
}

private fun optionalParashaId(field: String): Int? =
    if (field.isEmpty()) null else field.toIntOrNull() ?: INVALID_OPTIONAL_FIELD

private fun validParashaUnit(unitId: Int?, targeted: Boolean): Boolean = when {
    unitId == INVALID_OPTIONAL_FIELD -> false
    unitId == null -> targeted
    else -> unitId in 1..LAST_PARASHA_UNIT_ID
}

private fun validParashaPerek(perekId: Int?): Boolean =
    perekId == null || perekId in 1..AppLink.LAST_PEREK_ID

private fun validParashaShape(unitId: Int?, perekId: Int?): Boolean =
    unitId == null || unitId == INVALID_OPTIONAL_FIELD || perekId == null

private const val FIELD_SEPARATOR = ","
private const val INVALID_OPTIONAL_FIELD = -1
private const val PARASHA_TARGET_SCHEMA_VERSION = 5
private const val LAST_PARASHA_UNIT_ID = 54
private const val PARASHA_LEGACY_FIELDS = 2
private const val PARASHA_TARGET_FIELDS = 3
private const val PEDIA_CATEGORY_FIELD_COUNT = 3
private const val ARTICLE_LIST_FIELDS = 3
private const val ARTICLE_DETAIL_FIELDS = 5
private const val SEARCH_EXCERPT_FIELD = 3
private const val SEARCH_PHRASE_FIELD = 4
private const val TEXT_ENCODING = "UTF-8"
