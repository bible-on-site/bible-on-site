package com.tanah.daily929.dev.search

/**
 * One searchable navigation destination: display copy, the route identity the
 * shell understands, and extra Hebrew+English search terms folded into the
 * matching haystack.
 */
class NavigationSearchItem(
    /** Exact Hebrew title copy. */
    val title: String,
    /** Exact Hebrew subtitle copy. */
    val subtitle: String,
    /** The shell destination route name, or [NavigationSearchCatalog.INDEX_ACTION] for the perek picker. */
    val route: String,
    /** Extra Hebrew+English search terms. */
    val searchTerms: String,
)

/**
 * The fixed local navigation-destination catalog — always available with no
 * content index or connection. Port of the reference `HomeNavigationSearch`:
 * all query tokens must appear in the destination's combined
 * title+subtitle+search-terms haystack, and an empty query surfaces the first
 * four destinations as suggestions. The home destination rides last exactly
 * like the reference's home-navigation build.
 */
object NavigationSearchCatalog {
    /** The in-place index action opening the perek picker instead of navigating. */
    const val INDEX_ACTION = "@index"

    /** How many destinations an empty query surfaces as suggestions. */
    private const val EMPTY_QUERY_SUGGESTIONS = 4

    /** The destination inventory in contractual order — home rides last. */
    val destinations: List<NavigationSearchItem> = listOf(
        NavigationSearchItem(
            "לוח שנה", "לוח הלימוד והפרק לפי תאריך", "learningCalendar", "calendar date תאריך לוח לימוד יומי",
        ),
        NavigationSearchItem("מסורה", "חלוקה מסורתית", "masora", "masora פרשיות חלוקה מסורתית"),
        NavigationSearchItem("רבנים וכותבים", "לימוד ומאמרים מזוויות נוספות", "authors", "authors רבנים כותבים מאמרים"),
        NavigationSearchItem("ניווט בתנ\"ך", "בחירת ספר ופרק", INDEX_ACTION, "index bible ספר פרק חיפוש אינדקס התנ\"ך"),
        NavigationSearchItem(
            "העדפות", "הגדרות התצוגה והלימוד", "preferences", "settings preferences הגדרות גופן תצוגה",
        ),
        NavigationSearchItem(
            "תנכפדיה", "אנשים, מקומות ומושגים", "tanahpedia", "tanahpedia encyclopedia אנציקלופדיה מפה מקומות",
        ),
        NavigationSearchItem("פרשת השבוע", "פרשות התורה", "parashaList", "parasha פרשה שבוע תורה"),
        NavigationSearchItem("מועדים", "לימוד לחגים ולמועדים", "moadimList", "holidays חגים חג מועדים"),
        NavigationSearchItem("עלון יומי", "דף הלימוד היומי", "bulletin", "bulletin עלון דף יומי"),
        NavigationSearchItem("צור קשר", "יצירת קשר עם צוות המיזם", "contact", "contact משוב עזרה תמיכה"),
        NavigationSearchItem("תרומות", "תמיכה במיזם", "donations", "donate תרומה תמיכה במיזם"),
        NavigationSearchItem("תנאי שימוש", "תנאי השימוש והפרטיות", "terms", "terms privacy פרטיות תנאי שימוש"),
        NavigationSearchItem("בית", "מסך הבית והפרק היומי", "home", "home תפריט ראשי דף הבית"),
    )

    /** Finds destinations whose combined haystack contains every query token. */
    fun find(query: String): List<NavigationSearchItem> {
        val tokens = SearchText.tokens(query)
        if (tokens.isEmpty()) {
            return destinations.take(EMPTY_QUERY_SUGGESTIONS)
        }
        return destinations.filter { item ->
            val haystack = SearchText.normalize("${item.title} ${item.subtitle} ${item.searchTerms}")
            tokens.all { haystack.contains(it) }
        }
    }
}
