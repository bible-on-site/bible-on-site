package com.tanah.daily929.dev.shell.search

import com.tanah.daily929.dev.articles.AuthorsPolicy
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.navigation.ShellRoute.ScaffoldDestination
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.ReaderReadingMetric
import com.tanah.daily929.dev.network.SearchArticlesOperation
import com.tanah.daily929.dev.reader.perushim.SearchText
import com.tanah.daily929.dev.shell.scaffoldTitle
import com.tanah.daily929.dev.tanahpedia.PediaLoad
import com.tanah.daily929.dev.tanahpedia.PediaSearchHit
import com.tanah.daily929.dev.tanahpedia.validPediaSlug
import kotlin.math.abs

internal enum class GlobalSearchKind(val label: String) {
    SCREEN("מסך"),
    PEREK("פרק"),
    AUTHOR("רב"),
    ARTICLE("תוכן מאמרים"),
    TANAHPEDIA("תנכפדיה"),
    PASUK("תוכן פסוק"),
    PERUSH("תוכן פירוש"),
    ;

    val flag: Int get() = 1 shl ordinal
}

internal data class GlobalSearchHit(
    val title: String,
    val subtitle: String,
    val route: ShellRoute?,
    val readingMetric: ReaderReadingMetric? = null,
    val articleMatch: ArticleSearchMatch? = null,
    val kind: GlobalSearchKind = defaultSearchKind(route),
    val snippetMatch: IntRange? = null,
)

private fun defaultSearchKind(route: ShellRoute?) = when (route) {
    is ShellRoute.PerekReader -> GlobalSearchKind.PEREK
    is ShellRoute.ArticleList -> GlobalSearchKind.AUTHOR
    is ShellRoute.ArticleDetail -> GlobalSearchKind.ARTICLE
    is ShellRoute.TanahpediaEntry -> GlobalSearchKind.TANAHPEDIA
    else -> GlobalSearchKind.SCREEN
}

internal const val MAX_LOCAL_SEARCH_RESULTS = 50
internal const val LOCAL_SEARCH_PAGE_SIZE = 10

internal class LocalSearchPage(requestedLimit: Int) {
    val visibleLimit = requestedLimit.coerceIn(1, MAX_LOCAL_SEARCH_RESULTS)
    val contentLimit = (visibleLimit + 1).coerceAtMost(MAX_LOCAL_SEARCH_RESULTS)

    fun nextLimit(hitCount: Int): Int? =
        if (hitCount > visibleLimit && visibleLimit < MAX_LOCAL_SEARCH_RESULTS) {
            (visibleLimit + LOCAL_SEARCH_PAGE_SIZE).coerceAtMost(MAX_LOCAL_SEARCH_RESULTS)
        } else {
            null
        }
}

internal data class ArticleSearchMatch(val score: Double, val semanticScore: Double, val lexicalScore: Double)

internal fun visibleGlobalSearchHits(
    local: List<GlobalSearchHit>,
    tanahpedia: List<GlobalSearchHit>,
    localLimit: Int,
    kinds: Set<GlobalSearchKind> = GlobalSearchKind.entries.toSet(),
): List<GlobalSearchHit> = local.filter { it.kind in kinds }.balanceVerseHits().take(localLimit) +
    tanahpedia.filter { it.kind in kinds }

private fun List<GlobalSearchHit>.balanceVerseHits(): List<GlobalSearchHit> {
    val notes = count { it.kind == GlobalSearchKind.PERUSH }
    if (notes == 0) return this
    val verses = count { it.kind == GlobalSearchKind.PASUK }
    val contentCapacity = (MAX_LOCAL_SEARCH_RESULTS - (size - verses - notes)).coerceAtLeast(0)
    val noteSlots = minOf(notes, contentCapacity - contentCapacity / 2)
    var verseSlots = contentCapacity - noteSlots
    return filter { it.kind != GlobalSearchKind.PASUK || verseSlots-- > 0 }
}

internal fun List<PediaSearchHit>.toGlobalSearchHits() = filter { validPediaSlug(it.uniqueName) }
    .map { GlobalSearchHit(it.title, it.excerpt.orEmpty(), ShellRoute.TanahpediaEntry(it.uniqueName)) }

internal fun PediaLoad<List<GlobalSearchHit>>.hitsOrEmpty() =
    (this as? PediaLoad.Ready)?.value.orEmpty()

internal fun mergeArticleSearchHits(
    local: List<GlobalSearchHit>,
    remote: List<SearchArticlesOperation.Hit>,
    phrase: String,
): List<GlobalSearchHit> {
    val byId = remote.distinctBy { it.articleId }.associateByTo(linkedMapOf()) { it.articleId }
    val seen = mutableSetOf<Int>()
    val merged = local.mapNotNull { hit ->
        val articleId = (hit.route as? ShellRoute.ArticleDetail)?.articleId
        when {
            articleId == null -> hit
            !seen.add(articleId) -> null
            else -> byId.remove(articleId)?.toGlobalSearchHit(phrase, hit.readingMetric) ?: hit
        }
    }
    return merged + byId.values.map { it.toGlobalSearchHit(phrase) }
}

private fun SearchArticlesOperation.Hit.toGlobalSearchHit(
    phrase: String,
    localReadingMetric: ReaderReadingMetric? = null,
): GlobalSearchHit {
    val snippet = excerpt.takeIf { it.isNotBlank() }
    return GlobalSearchHit(
        title = name,
        subtitle = snippet ?: authorName.orEmpty().ifBlank { source.orEmpty() },
        route = ShellRoute.ArticleDetail(articleId, perekId, searchExcerpt = snippet, searchPhrase = phrase.trim()),
        readingMetric = readingMetric ?: localReadingMetric,
        articleMatch = ArticleSearchMatch(score, semanticScore, lexicalScore),
    )
}

internal class GlobalSearchIndex(
    catalog: PerekCatalog?,
    starter: GetStarterOperation.StarterSnapshot? = null,
    abstractText: (String) -> String = { it },
) {
    private val starterEntries = StarterSearchEntries(starter, abstractText)
    private val perakim = catalog?.let {
        it.perakim.values.sortedBy { perek -> perek.perekId }.map { perek ->
            PerekEntry(
                GlobalSearchHit(
                    title = checkNotNull(catalog.perekSource(perek.perekId)),
                    subtitle = perek.header,
                    route = ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, perek.perekId),
                ),
            )
        }
    }.orEmpty()

    fun find(phrase: String, kinds: Set<GlobalSearchKind> = GlobalSearchKind.entries.toSet()): List<GlobalSearchHit> {
        val query = SearchText.normalize(phrase)
        if (query.isEmpty()) {
            return if (GlobalSearchKind.SCREEN in kinds) screens.take(SUGGESTION_COUNT).map { it.hit } else emptyList()
        }
        val tokens = query.split(' ')
        val screenHits = if (GlobalSearchKind.SCREEN in kinds) {
            screens.filter { screen -> tokens.all { it in screen.haystack } }.map { it.hit }
        } else {
            emptyList()
        }
        val perekHits = if (GlobalSearchKind.PEREK in kinds) findPerakim(query, tokens) else emptyList()
        return screenHits + perekHits + starterEntries.find(phrase, query, kinds)
    }

    private fun findPerakim(query: String, tokens: List<String>): List<GlobalSearchHit> {
        val referenceTokens = tokens.map { token ->
            token.toIntOrNull()?.takeIf { it in 1..MAX_PEREK_NUMBER }?.let(Gematria::toLetters) ?: token
        }
        val textQuery = MatchQuery(query, tokens)
        val referenceQuery = MatchQuery(referenceTokens.joinToString(" "), referenceTokens)
        return perakim.asSequence()
            .map { entry -> entry.hit to maxOf(referenceQuery.match(entry.source), textQuery.match(entry.header)) }
            .filter { (_, rank) -> rank != Match.NONE }
            .sortedByDescending { (_, rank) -> rank }
            .map { (hit, _) -> hit }
            .toList()
    }

    private class PerekEntry(val hit: GlobalSearchHit) {
        val source = SearchText.normalize(hit.title)
        val header = SearchText.normalize(hit.subtitle)
    }

    private class ScreenEntry(val hit: GlobalSearchHit, terms: String) {
        val haystack = SearchText.normalize("${hit.title} ${hit.subtitle} $terms")
    }

    private enum class Match { NONE, FUZZY, PREFIXES, WORDS, PHRASE, EXACT }

    private class MatchQuery(private val phrase: String, private val tokens: List<String>) {
        private val wholePhrase = " $phrase "

        fun match(text: String): Match = when {
            text == phrase -> Match.EXACT
            wholePhrase in " $text " -> Match.PHRASE
            else -> matchWords(text.split(' '))
        }

        private fun matchWords(words: List<String>): Match = when {
            tokens.all { it in words } -> Match.WORDS
            tokens.all { token -> words.any { it.startsWith(token) } } -> Match.PREFIXES
            tokens.all { token -> words.any { it.startsWith(token) || fuzzyMatch(it, token) } } -> Match.FUZZY
            else -> Match.NONE
        }

        private fun fuzzyMatch(word: String, token: String): Boolean {
            val limit = when {
                token.length < MIN_FUZZY_LENGTH -> 0
                token.length < MIN_TWO_EDIT_LENGTH -> 1
                else -> 2
            }
            return limit > 0 && abs(word.length - token.length) <= limit &&
                withinEditDistance(word, token, limit)
        }

        private fun withinEditDistance(word: String, token: String, limit: Int): Boolean {
            var previous = IntArray(token.length + 1) { it }
            var current = IntArray(token.length + 1)
            for (row in word.indices) {
                current[0] = row + 1
                for (column in token.indices) {
                    val substitution = if (word[row] == token[column]) 0 else 1
                    current[column + 1] = minOf(
                        current[column] + 1,
                        previous[column + 1] + 1,
                        previous[column] + substitution,
                    )
                }
                if (current.min() > limit) return false
                val swap = previous
                previous = current
                current = swap
            }
            return previous[token.length] <= limit
        }
    }

    private companion object {
        const val SUGGESTION_COUNT = 4
        const val MAX_PEREK_NUMBER = 929
        const val MIN_FUZZY_LENGTH = 4
        const val MIN_TWO_EDIT_LENGTH = 8

        val screens = listOf(
            screen(
                "לוח הלימוד והפרק לפי תאריך", "calendar date תאריך לוח לימוד יומי",
                ScaffoldDestination.LEARNING_CALENDAR,
            ),
            screen("חלוקה מסורתית", "masora פרשיות חלוקה מסורתית", ScaffoldDestination.MASORA),
            screen(
                "לימוד ומאמרים מזוויות נוספות", "authors רבנים וכותבים מאמרים",
                ScaffoldDestination.AUTHORS,
            ),
            ScreenEntry(GlobalSearchHit("ניווט בתנ\"ך", "בחירת ספר ופרק", null), "index bible ספר פרק חיפוש אינדקס"),
            ScreenEntry(GlobalSearchHit("בית", "מסך הבית והפרק היומי", ShellRoute.Home), "home תפריט ראשי דף הבית"),
            screen(
                "הגדרות התצוגה והלימוד", "settings preferences הגדרות גופן תצוגה",
                ScaffoldDestination.PREFERENCES,
            ),
            screen(
                "אנשים, מקומות ומושגים", "tanahpedia encyclopedia אנציקלופדיה מפה מקומות",
                ScaffoldDestination.TANAHPEDIA,
            ),
            screen("פרשות התורה", "parasha פרשת השבוע פרשה שבוע תורה", ScaffoldDestination.PARASHA_LIST),
            screen("לימוד לחגים ולמועדים", "holidays חגים חג מועדים", ScaffoldDestination.MOADIM_LIST),
            screen("דף הלימוד היומי", "bulletin עלון דף יומי", ScaffoldDestination.BULLETIN),
            screen("יצירת קשר עם צוות המיזם", "contact צור קשר משוב עזרה תמיכה", ScaffoldDestination.CONTACT),
            screen("תמיכה במיזם", "donate תרומה תמיכה במיזם", ScaffoldDestination.DONATIONS),
            screen("תנאי השימוש והפרטיות", "terms privacy פרטיות תנאי שימוש", ScaffoldDestination.TERMS),
        )

        fun screen(subtitle: String, terms: String, destination: ScaffoldDestination) =
            ScreenEntry(GlobalSearchHit(destination.scaffoldTitle, subtitle, ShellRoute.Scaffold(destination)), terms)
    }
}

private class StarterSearchEntries(
    starter: GetStarterOperation.StarterSnapshot?,
    abstractText: (String) -> String,
) {
    private val authorNames = starter?.authors.orEmpty().associate { it.id to it.name }
    private val authors = AuthorsPolicy.sorted(starter?.authors.orEmpty()).map { author ->
        SearchEntry(
            GlobalSearchHit(author.name, author.details, ShellRoute.ArticleList(authorId = author.id)),
            AuthorsPolicy.searchableText(author),
        )
    }
    private val articles = starter?.articles.orEmpty().map { article ->
        val author = authorNames[article.authorId].orEmpty()
        val preview = article.abstract?.let(abstractText).orEmpty()
        ArticleEntry(
            title = article.name,
            subtitle = author.ifBlank { preview },
            route = ShellRoute.ArticleDetail(article.id, article.perekId),
            haystack = SearchText.normalize("${article.name} $preview $author"),
            readingMetric = article.readingMetric,
        )
    }

    fun find(phrase: String, query: String, kinds: Set<GlobalSearchKind>): List<GlobalSearchHit> = buildList {
        if (GlobalSearchKind.AUTHOR in kinds) {
            val authorQuery = AuthorsPolicy.query(phrase)
            authors.filter { authorQuery in it.haystack }.mapTo(this) { it.hit }
        }
        if (GlobalSearchKind.ARTICLE in kinds) {
            val searchPhrase = phrase.trim().takeIf { it.isNotEmpty() }
            articles.filter { query in it.haystack }.mapTo(this) { entry ->
                GlobalSearchHit(
                    entry.title, entry.subtitle, entry.route.copy(searchPhrase = searchPhrase), entry.readingMetric,
                )
            }
        }
    }

    private data class SearchEntry(val hit: GlobalSearchHit, val haystack: String)

    private data class ArticleEntry(
        val title: String,
        val subtitle: String,
        val route: ShellRoute.ArticleDetail,
        val haystack: String,
        val readingMetric: ReaderReadingMetric?,
    )
}
