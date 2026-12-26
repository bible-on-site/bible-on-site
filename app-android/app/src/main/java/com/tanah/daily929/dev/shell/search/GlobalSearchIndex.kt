package com.tanah.daily929.dev.shell.search

import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.navigation.ShellRoute.ScaffoldDestination
import com.tanah.daily929.dev.reader.perushim.SearchText
import com.tanah.daily929.dev.shell.scaffoldTitle
import com.tanah.daily929.dev.tanahpedia.PediaSearchHit
import com.tanah.daily929.dev.tanahpedia.validPediaSlug
import kotlin.math.abs

internal data class GlobalSearchHit(
    val title: String,
    val subtitle: String,
    val route: ShellRoute?,
) {
    val isPerek: Boolean get() = route is ShellRoute.PerekReader
    val isTanahpedia: Boolean get() = route is ShellRoute.TanahpediaEntry
}

internal fun visibleGlobalSearchHits(
    local: List<GlobalSearchHit>,
    tanahpedia: List<GlobalSearchHit>,
    localLimit: Int,
): List<GlobalSearchHit> = local.take(localLimit) + tanahpedia

internal fun List<PediaSearchHit>.toGlobalSearchHits() = filter { validPediaSlug(it.uniqueName) }
    .map { GlobalSearchHit(it.title, it.excerpt.orEmpty(), ShellRoute.TanahpediaEntry(it.uniqueName)) }

internal class GlobalSearchIndex(catalog: PerekCatalog?) {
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

    fun find(phrase: String): List<GlobalSearchHit> {
        val query = SearchText.normalize(phrase)
        if (query.isEmpty()) {
            return screens.take(SUGGESTION_COUNT).map { it.hit }
        }
        val tokens = query.split(' ')
        val referenceTokens = tokens.map { token ->
            token.toIntOrNull()?.takeIf { it in 1..MAX_PEREK_NUMBER }?.let(Gematria::toLetters) ?: token
        }
        val textQuery = MatchQuery(query, tokens)
        val referenceQuery = MatchQuery(referenceTokens.joinToString(" "), referenceTokens)
        val screenHits = screens.filter { screen -> tokens.all { it in screen.haystack } }.map { it.hit }
        val perekHits = perakim.asSequence()
            .map { entry -> entry.hit to maxOf(referenceQuery.match(entry.source), textQuery.match(entry.header)) }
            .filter { (_, rank) -> rank != Match.NONE }
            .sortedByDescending { (_, rank) -> rank }
            .map { (hit, _) -> hit }
            .toList()
        return screenHits + perekHits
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
