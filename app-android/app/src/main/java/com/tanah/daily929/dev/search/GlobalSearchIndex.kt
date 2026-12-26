package com.tanah.daily929.dev.search

import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.navigation.ShellRoute.ScaffoldDestination

/**
 * One canonical local navigation or perek match. The global-search shell and
 * the unified pipeline share this index so spelling variants, token tiers and
 * destination identity can never drift between search surfaces.
 */
data class GlobalSearchHit(
    val title: String,
    val subtitle: String,
    val route: ShellRoute?,
    val perekId: Int? = null,
    val seferId: Int? = null,
    val score: Int = 0,
) {
    val isPerek: Boolean get() = route is ShellRoute.PerekReader
}

/**
 * Shared local screen+perek index. Screen matching is token containment over
 * the fixed destination catalog; perek matching is the exact reference scoring
 * pipeline, including digit-to-Hebrew-letter reference transforms.
 */
class GlobalSearchIndex(catalog: PerekCatalog?) {
    private val perakim = catalog?.let {
        it.perakim.values.sortedBy { perek -> perek.perekId }.map { perek ->
            val perekId = perek.perekId
            GlobalSearchHit(
                title = checkNotNull(catalog.perekSource(perekId)),
                subtitle = perek.header,
                route = ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, perekId),
                perekId = perekId,
                seferId = perek.seferId,
            )
        }
    }.orEmpty()

    /** Combined global-search ordering: screen destinations before content perakim. */
    fun find(phrase: String): List<GlobalSearchHit> = findScreens(phrase) + findPerakim(phrase)

    /** Screen suggestions for an empty query, otherwise every matching screen destination. */
    fun findScreens(phrase: String): List<GlobalSearchHit> {
        val tokens = SearchText.tokens(phrase)
        if (tokens.isEmpty()) {
            return screens.take(SUGGESTION_COUNT).map { it.hit }
        }
        return screens.filter { screen -> tokens.all { it in screen.haystack } }.map { it.hit }
    }

    /** Every perek whose source or header scores against [phrase], in relevance then canonical order. */
    fun findPerakim(phrase: String): List<GlobalSearchHit> {
        val query = SearchText.normalize(phrase)
        if (query.isEmpty()) {
            return emptyList()
        }
        val tokens = query.split(' ')
        val referenceTokens = tokens.map { token ->
            token.toIntOrNull()?.takeIf { it in 1..MAX_PEREK_NUMBER }?.let(Gematria::toLetters) ?: token
        }
        val referenceQuery = referenceTokens.joinToString(" ")
        return perakim.asSequence()
            .map { hit ->
                val score = maxOf(
                    SearchText.scoreNormalized(hit.title, referenceQuery),
                    SearchText.scoreNormalized(hit.subtitle, query),
                )
                hit to score
            }
            .filter { (_, score) -> score > 0 }
            .sortedWith(
                compareByDescending<Pair<GlobalSearchHit, Int>> { (_, score) -> score }
                    .thenBy { (hit, _) -> hit.perekId ?: Int.MAX_VALUE },
            )
            .map { (hit, score) -> hit.copy(score = score) }
            .toList()
    }

    private class ScreenEntry(val hit: GlobalSearchHit, terms: String) {
        val haystack = SearchText.normalize("${hit.title} ${hit.subtitle} $terms")
    }

    private companion object {
        const val SUGGESTION_COUNT = 4
        const val MAX_PEREK_NUMBER = 929

        val screens = listOf(
            screen(
                "לוח שנה", "לוח הלימוד והפרק לפי תאריך", "calendar date תאריך לוח לימוד יומי",
                ScaffoldDestination.LEARNING_CALENDAR,
            ),
            screen("מסורה", "חלוקה מסורתית", "masora פרשיות חלוקה מסורתית מסורה על הפרק", ScaffoldDestination.MASORA),
            screen(
                "רבנים וכותבים", "לימוד ומאמרים מזוויות נוספות", "authors רבנים כותבים מאמרים הרבנים הכותבים",
                ScaffoldDestination.AUTHORS,
            ),
            ScreenEntry(
                GlobalSearchHit("ניווט בתנ\"ך", "בחירת ספר ופרק", null),
                "index bible ספר פרק חיפוש אינדקס התנ\"ך",
            ),
            screen(
                "העדפות", "הגדרות התצוגה והלימוד", "settings preferences הגדרות גופן תצוגה",
                ScaffoldDestination.PREFERENCES,
            ),
            screen(
                "תנכפדיה", "אנשים, מקומות ומושגים", "tanahpedia encyclopedia אנציקלופדיה מפה מקומות",
                ScaffoldDestination.TANAHPEDIA,
            ),
            screen(
                "פרשת השבוע", "פרשות התורה", "parasha פרשה שבוע תורה פרשת השבוע על הפרק",
                ScaffoldDestination.PARASHA_LIST,
            ),
            screen(
                "מועדים", "לימוד לחגים ולמועדים", "holidays חגים חג מועדים על הפרק",
                ScaffoldDestination.MOADIM_LIST,
            ),
            screen("עלון יומי", "דף הלימוד היומי", "bulletin עלון דף יומי", ScaffoldDestination.BULLETIN),
            screen(
                "צור קשר", "יצירת קשר עם צוות המיזם", "contact משוב עזרה תמיכה צור קשר יצירת",
                ScaffoldDestination.CONTACT,
            ),
            screen("תרומות", "תמיכה במיזם", "donate תרומה תמיכה במיזם", ScaffoldDestination.DONATIONS),
            screen(
                "תנאי שימוש", "תנאי השימוש והפרטיות", "terms privacy פרטיות תנאי שימוש ופרטיות",
                ScaffoldDestination.TERMS,
            ),
            // The home-navigation preview appends Home after the fixed destinations;
            // it never displaces the first-four empty-query suggestions.
            ScreenEntry(GlobalSearchHit("בית", "מסך הבית והפרק היומי", ShellRoute.Home), "home תפריט ראשי דף הבית"),
        )

        fun screen(title: String, subtitle: String, terms: String, destination: ScaffoldDestination) =
            ScreenEntry(GlobalSearchHit(title, subtitle, ShellRoute.Scaffold(destination)), terms)
    }
}
