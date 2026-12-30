package com.tanah.daily929.dev.search

import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.reader.perushim.ReadingTimeFormatter

/**
 * The unified result model — every hit renders a category chip (the Hebrew
 * kind name), a title, and an HTML snippet with the matched phrase
 * highlighted. Port of the reference `SearchResult` hierarchy; the routing
 * payloads ride on the concrete kinds.
 */
sealed class SearchResult {
    /** The exact normalized-or-raw phrase that produced this hit. */
    abstract val searchPhrase: String

    /** Which search kind produced this hit. */
    abstract val kind: SearchKind

    /** The primary line of the result row. */
    abstract val title: String

    /** The highlighted snippet line, HTML with `<b>` around matches. */
    abstract val subtitleHtml: String

    /** Relevance score; screens pin at [SCREEN_SCORE] so navigation always ranks top. */
    abstract val score: Int

    /** Commentator-era ordering key; [Int.MAX_VALUE] when the hit carries no generation. */
    open val generationOrder: Int = Int.MAX_VALUE

    /** Canonical source ordering key: perek × 1000 + pasuk where the hit has one. */
    open val sourceOrder: Int = Int.MAX_VALUE

    /** Thumbnail URL where the result kind carries one (authors), else null. */
    open val thumbnailUrl: String? = null

    /**
     * Reading-time metadata for result kinds backed by a persisted
     * full-content metric. Null everywhere else, so non-article catalogues
     * never gain a badge.
     */
    open val readingTimeBadge: String? = null

    /** The category chip copy — the Hebrew kind name. */
    val category: String get() = kind.hebrewName

    /** Scoring constants of the result model. */
    companion object {
        /** The pinned screen-result score — navigation always ranks top. */
        const val SCREEN_SCORE = 100_000

        /** Object-storage base of author images — exact reference URL contract. */
        private const val AUTHOR_IMAGE_BASE_URL = "https://bible-on-site-assets.s3.il-central-1.amazonaws.com/authors"

        /** High-resolution author image URL for [authorId]. */
        fun authorImageUrlFor(authorId: Int): String = "$AUTHOR_IMAGE_BASE_URL/high-res/$authorId.jpg"
    }
}

/** One navigation-destination hit of the local screen index. */
class ScreenSearchResult(
    /** The destination route; null is the in-place perek-picker action. */
    val route: ShellRoute?,
    /** Rendered destination title. */
    val destinationTitle: String,
    /** Rendered destination supporting copy. */
    val destinationSubtitle: String,
    override val searchPhrase: String,
) : SearchResult() {
    override val kind: SearchKind = SearchKind.SCREEN
    override val title: String = destinationTitle
    override val subtitleHtml: String = SearchSnippet.escapeHtml(destinationSubtitle)
    override val score: Int = SCREEN_SCORE
    override val generationOrder: Int = Int.MIN_VALUE
    override val sourceOrder: Int = Int.MIN_VALUE
}

/** One author hit against the starter snapshot. */
class AuthorSearchResult(
    /** Canonical author id. */
    val authorId: Int,
    /** Author display name. */
    val authorName: String,
    /** Author bio/details source the snippet is built from. */
    val details: String,
    override val searchPhrase: String,
) : SearchResult() {
    override val kind: SearchKind = SearchKind.AUTHOR
    override var title: String = authorName
    override val subtitleHtml: String = SearchSnippet.snippet(details, searchPhrase)
    override var score: Int = 0
    override var thumbnailUrl: String? = null
}

/** One perek hit by name or source. */
class PerekSearchResult(
    /** Canonical perek id. */
    val perekId: Int,
    /** The sefer this perek belongs to. */
    val seferId: Int,
    /** Formatted source label (e.g. בראשית א). */
    val source: String,
    /** Perek header text the snippet is built from. */
    val header: String,
    override val searchPhrase: String,
) : SearchResult() {
    override val kind: SearchKind = SearchKind.PEREK
    override var title: String = source
    override val subtitleHtml: String = SearchSnippet.snippet(header, searchPhrase)
    override var score: Int = 0
    override val generationOrder: Int = Int.MIN_VALUE
    override val sourceOrder: Int get() = perekId * PEREK_SOURCE_ORDER_FACTOR
}

/** One pasuk-content hit of the FTS5 verses index. */
class PasukSearchResult(
    /** Canonical perek id. */
    val perekId: Int,
    /** Pasuk number within the perek. */
    val pasukNumber: Int,
    /** Plain verse text the hit resolved. */
    val verseText: String,
    override val searchPhrase: String,
) : SearchResult() {
    override val kind: SearchKind = SearchKind.PASUK
    override var title: String = ""
    override val subtitleHtml: String = SearchSnippet.snippet(verseText, searchPhrase)
    override var score: Int = 0
    override var generationOrder: Int = Int.MAX_VALUE
    override val sourceOrder: Int get() = perekId * PEREK_SOURCE_ORDER_FACTOR + pasukNumber
}

/** One commentary-content hit of the FTS5 notes index. */
class PerushSearchResult(
    /** Canonical perush id of the matched note. */
    val perushId: Int,
    /** Canonical perek id. */
    val perekId: Int,
    /** Pasuk number within the perek. */
    val pasukNumber: Int,
    /** Note index within the pasuk — exact hit identity for landing. */
    val noteIdx: Int,
    /** Plain note text the hit resolved. */
    val noteText: String,
    override val searchPhrase: String,
) : SearchResult() {
    override val kind: SearchKind = SearchKind.PERUSH
    override var title: String = ""
    override val subtitleHtml: String = SearchSnippet.snippet(noteText, searchPhrase)
    override var score: Int = 0
    override var generationOrder: Int = Int.MAX_VALUE
    override val sourceOrder: Int get() = perekId * PEREK_SOURCE_ORDER_FACTOR + pasukNumber
}

/** Article hit attribution metadata — the author display name and formatted perek label. */
class ArticleHitAttribution(
    /** Author display name. */
    val authorName: String,
    /** Formatted perek label of the article. */
    val source: String,
)

/**
 * One remote semantic article-content hit. [readingTimeSeconds] is the
 * persisted metric over the full article body — never the excerpt — or null
 * when the API batched no metric, in which case no badge renders.
 */
class ArticleSearchResult(
    /** Canonical article id. */
    val articleId: Int,
    /** The perek the article attaches to. */
    val perekId: Int,
    /** Author and source attribution of the hit. */
    val attribution: ArticleHitAttribution,
    /** The API excerpt the snippet highlights. */
    val excerpt: String,
    override val searchPhrase: String,
) : SearchResult() {
    override val kind: SearchKind = SearchKind.ARTICLES
    override var title: String = ""
    override val subtitleHtml: String = SearchSnippet.snippet(excerpt, searchPhrase)
    override var score: Int = 0

    /** Persisted full-body reading metric in seconds, or null when absent — assigned with the hit's score. */
    var readingTimeSeconds: Int? = null
    override val readingTimeBadge: String? get() = readingTimeSeconds?.let { formatReadingTimeBadge(it) }
}

/**
 * One remote Tanahpedia encyclopedia-entry hit. [uniqueName] is the canonical
 * slug used for navigation — never the raw alias the reader typed.
 */
class TanahpediaSearchResult(
    /** Canonical entry id. */
    val entryId: String,
    /** The canonical slug navigation resolves. */
    val uniqueName: String,
    /** Entry title. */
    val entryTitle: String,
    /** The API excerpt the snippet highlights. */
    val excerpt: String,
    override val searchPhrase: String,
    override val score: Int,
) : SearchResult() {
    override val kind: SearchKind = SearchKind.TANAHPEDIA
    override val title: String = entryTitle
    override val subtitleHtml: String =
        if (excerpt.isBlank()) "" else SearchSnippet.snippet(excerpt, searchPhrase)
}

/** The perek factor of the canonical source ordering — perek × 1000 + pasuk. */
internal const val PEREK_SOURCE_ORDER_FACTOR = 1000

/**
 * The shared rounded reading-time label — delegates to the shipped single
 * source of truth so article badges and perushim badges never diverge.
 */
internal fun formatReadingTimeBadge(seconds: Int): String? =
    ReadingTimeFormatter.formatReadingTimeLabel(seconds)
