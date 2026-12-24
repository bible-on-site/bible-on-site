package com.tanah.daily929.dev.shell.home

import com.tanah.daily929.dev.R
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
        /** The automation-id resource entry — migration-critical, never rename. */
        val automationId: Int,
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
        Tile(R.id.HomeIndex, "ניווט בתנ\"ך", "לפי ספר ופרק", destination = null),
        Tile(R.id.HomeCalendar, "לוח שנה", "בקצב של היום שלך", ShellRoute.ScaffoldDestination.LEARNING_CALENDAR),
        Tile(
            R.id.HomeParasha, "פרשה על הפרק",
            "סיפורי התורה, לפי פרשות. עוד שבוע, עוד מבט.",
            ShellRoute.ScaffoldDestination.PARASHA_LIST,
        ),
        Tile(R.id.HomeTanahpedia, "תנכפדיה", "אנשים, מקומות ומושגים", ShellRoute.ScaffoldDestination.TANAHPEDIA),
        Tile(R.id.HomeMasora, "מסורה על הפרק", "חלוקה מסורתית", ShellRoute.ScaffoldDestination.MASORA, isMasora = true),
        Tile(
            R.id.HomeMoadim, "מועדים על הפרק",
            "קריאות החגים ומועדים, מקורותיהם בתנ\"ך ומאמרים",
            ShellRoute.ScaffoldDestination.MOADIM_LIST,
        ),
        Tile(R.id.HomeAuthors, "הרבנים הכותבים", "איתור מאמר לפי המחבר", ShellRoute.ScaffoldDestination.AUTHORS),
        Tile(R.id.HomeBulletin, "עלון יומי", "גליון יומי אצלכם בתיבה", ShellRoute.ScaffoldDestination.BULLETIN),
        Tile(R.id.HomeContact, "יצירת קשר", "רעיונות, שאלות ומשוב", ShellRoute.ScaffoldDestination.CONTACT),
        Tile(R.id.HomeDonations, "תרומות", "תמיכה בתוכנית", ShellRoute.ScaffoldDestination.DONATIONS),
        Tile(R.id.HomeTerms, "תנאי שימוש ופרטיות", "", ShellRoute.ScaffoldDestination.TERMS),
    )
}
