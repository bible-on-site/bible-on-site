package com.tanah.daily929.dev.shell.home

import com.tanah.daily929.dev.navigation.ShellRoute

/**
 * The destination-tile inventory in contractual grid order — copy and
 * automation ids pinned by the home-screen specification. Tiles whose
 * destination content arrives with a later slice land on scaffold surfaces
 * that carry the route identity forward.
 */
internal object HomeTiles {

    /** One destination tile definition. */
    internal data class Tile(
        /** The automation-id compatibility name — migration-critical, never rename. */
        val automationId: String,
        /** Hebrew heading copy. */
        val heading: String,
        /** Hebrew subtitle copy, empty when the specification carries none. */
        val subtitle: String,
        /** The scaffold destination this tile pushes, or null for the index-picker tile. */
        val destination: ShellRoute.ScaffoldDestination?,
        /** Whether the tile is the masora tile gated by the preference. */
        val isMasora: Boolean = false,
    ) {
        /** Whether tapping opens the cascading 929 index rather than navigating. */
        val opensIndexPicker: Boolean get() = destination == null
    }

    /** The full tile inventory in grid order exactly as the specification tables it. */
    val all: List<Tile> = listOf(
        Tile("HomeIndex", "ניווט בתנ\"ך", "לפי ספר ופרק", destination = null),
        Tile("HomeCalendar", "לוח שנה", "בקצב של היום שלך", ShellRoute.ScaffoldDestination.LEARNING_CALENDAR),
        Tile(
            "HomeParasha", "פרשה על הפרק",
            "סיפורי התורה, לפי פרשות. עוד שבוע, עוד מבט.",
            ShellRoute.ScaffoldDestination.PARASHA_LIST,
        ),
        Tile("HomeTanahpedia", "תנכפדיה", "אנשים, מקומות ומושגים", ShellRoute.ScaffoldDestination.TANAHPEDIA),
        Tile("HomeMasora", "מסורה על הפרק", "חלוקה מסורתית", ShellRoute.ScaffoldDestination.MASORA, isMasora = true),
        Tile(
            "HomeMoadim", "מועדים על הפרק",
            "קריאות החגים ומועדים, מקורותיהם בתנ\"ך ומאמרים",
            ShellRoute.ScaffoldDestination.MOADIM_LIST,
        ),
        Tile("HomeAuthors", "הרבנים הכותבים", "איתור מאמר לפי המחבר", ShellRoute.ScaffoldDestination.AUTHORS),
        Tile("HomeBulletin", "עלון יומי", "גליון יומי אצלכם בתיבה", ShellRoute.ScaffoldDestination.BULLETIN),
        Tile("HomeContact", "יצירת קשר", "רעיונות, שאלות ומשוב", ShellRoute.ScaffoldDestination.CONTACT),
        Tile("HomeDonations", "תרומות", "תמיכה בתוכנית", ShellRoute.ScaffoldDestination.DONATIONS),
        Tile("HomeTerms", "תנאי שימוש ופרטיות", "", ShellRoute.ScaffoldDestination.TERMS),
    )
}
