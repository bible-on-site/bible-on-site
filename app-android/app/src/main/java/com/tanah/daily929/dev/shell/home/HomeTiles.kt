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
        val icon: HomeIcon,
        /** Whether the tile is the masora tile gated by the preference. */
        val isMasora: Boolean = false,
        val hero: Hero? = null,
    ) {
        /** Whether tapping opens the cascading 929 index rather than navigating. */
        val opensIndexPicker: Boolean get() = destination == null
    }

    internal data class Hero(val cta: String, val badge: String? = null)

    /** The full tile inventory in grid order exactly as the specification tables it. */
    val all: List<Tile> = listOf(
        Tile("HomeIndex", "ניווט בתנ\"ך", "לפי ספר ופרק", destination = null, icon = HomeIcon.Book),
        Tile(
            "HomeCalendar", "לוח שנה", "בקצב של היום שלך",
            ShellRoute.ScaffoldDestination.LEARNING_CALENDAR, HomeIcon.Calendar,
        ),
        Tile(
            "HomeParasha", "פרשה על הפרק",
            "סיפורי התורה, לפי פרשות. עוד שבוע, עוד מבט.",
            ShellRoute.ScaffoldDestination.PARASHA_LIST,
            HomeIcon.Book,
            hero = Hero("לכל הפרשות"),
        ),
        Tile(
            "HomeTanahpedia", "תנכפדיה", "אנשים, מקומות ומושגים",
            ShellRoute.ScaffoldDestination.TANAHPEDIA, HomeIcon.World,
        ),
        Tile(
            "HomeMasora", "מסורה על הפרק", "חלוקה מסורתית",
            ShellRoute.ScaffoldDestination.MASORA, HomeIcon.Book, isMasora = true,
        ),
        Tile(
            "HomeMoadim", "מועדים על הפרק",
            "קריאות החגים ומועדים, מקורותיהם בתנ\"ך ומאמרים",
            ShellRoute.ScaffoldDestination.MOADIM_LIST,
            HomeIcon.Calendar,
            hero = Hero("לחגים ולמועדים", "לימוד התנ\"ך במעגל השנה"),
        ),
        Tile(
            "HomeAuthors", "הרבנים הכותבים", "איתור מאמר לפי המחבר",
            ShellRoute.ScaffoldDestination.AUTHORS, HomeIcon.Person,
        ),
        Tile(
            "HomeBulletin", "עלון יומי", "גליון יומי אצלכם בתיבה",
            ShellRoute.ScaffoldDestination.BULLETIN, HomeIcon.Mail,
        ),
        Tile("HomeContact", "יצירת קשר", "רעיונות, שאלות ומשוב", ShellRoute.ScaffoldDestination.CONTACT, HomeIcon.Chat),
        Tile("HomeDonations", "תרומות", "תמיכה בתוכנית", ShellRoute.ScaffoldDestination.DONATIONS, HomeIcon.Heart),
        Tile("HomeTerms", "תנאי שימוש ופרטיות", "", ShellRoute.ScaffoldDestination.TERMS, HomeIcon.Document),
    )
}
