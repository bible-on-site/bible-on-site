package com.tanah.daily929.dev.shell.home

import androidx.compose.ui.graphics.Color
import com.tanah.daily929.dev.navigation.ShellRoute

/** The fixed home-brand colors catalogued in the MAUI home XAML. */
internal object HomeBrandColors {
    val navy = Color(0xFF102648)
    val brightBlue = Color(0xFF2866E7)
}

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
        /** The tile's exact accessibility description in the reference app. */
        val semanticDescription: String,
        /** The reference heading size in sp. Hero cards use 32. */
        val headingSizeSp: Int,
        /** Whether the tile is the masora tile gated by the preference. */
        val isMasora: Boolean = false,
        /** Whether the small tile uses the bright-blue brand treatment rather than the neutral surface. */
        val bright: Boolean = false,
        val hero: Hero? = null,
    ) {
        /** Whether tapping opens the cascading 929 index rather than navigating. */
        val opensIndexPicker: Boolean get() = destination == null
    }

    internal data class Hero(val cta: String, val badge: String? = null)

    /** The full tile inventory in grid order exactly as the specification tables it. */
    val all: List<Tile> = listOf(
        Tile(
            "HomeIndex", "ניווט בתנ\"ך", "לפי ספר ופרק",
            destination = null, icon = HomeIcon.Library,
            semanticDescription = "ניווט בתנ\"ך לפי ספר ופרק", headingSizeSp = 21,
        ),
        Tile(
            "HomeCalendar", "לוח שנה", "בקצב של היום שלך",
            ShellRoute.ScaffoldDestination.LEARNING_CALENDAR, HomeIcon.Calendar,
            semanticDescription = "לוח לימוד יומי", headingSizeSp = 24, bright = true,
        ),
        Tile(
            "HomeParasha", "פרשה על הפרק",
            "סיפורי התורה, לפי פרשות.\nעוד שבוע, עוד מבט.",
            ShellRoute.ScaffoldDestination.PARASHA_LIST,
            HomeIcon.BookOpen,
            semanticDescription = "פרשה על הפרק - לכל פרשות התורה", headingSizeSp = 32,
            hero = Hero("לכל הפרשות"),
        ),
        Tile(
            "HomeTanahpedia", "תנכפדיה", "אנשים, מקומות ומושגים",
            ShellRoute.ScaffoldDestination.TANAHPEDIA, HomeIcon.Globe,
            semanticDescription = "תנכפדיה - אנשים, מקומות ומושגים", headingSizeSp = 23, bright = true,
        ),
        Tile(
            "HomeMasora", "מסורה על הפרק", "חלוקה מסורתית",
            ShellRoute.ScaffoldDestination.MASORA, HomeIcon.BookOpen,
            semanticDescription = "מסורה על הפרק - חלוקה מסורתית", headingSizeSp = 21, isMasora = true,
        ),
        Tile(
            "HomeMoadim", "מועדים על הפרק",
            "קריאות החגים ומועדים, מקורותיהם בתנ\"ך ומאמרים",
            ShellRoute.ScaffoldDestination.MOADIM_LIST,
            HomeIcon.CalendarEmpty,
            semanticDescription = "מועדים על הפרק - לחגים ולמועדים", headingSizeSp = 32,
            hero = Hero("לחגים ולמועדים", "לימוד התנ\"ך במעגל השנה"),
        ),
        Tile(
            "HomeAuthors", "הרבנים הכותבים", "איתור מאמר לפי המחבר",
            ShellRoute.ScaffoldDestination.AUTHORS, HomeIcon.People,
            semanticDescription = "הרבנים הכותבים - איתור מאמר לפי המחבר", headingSizeSp = 23,
        ),
        Tile(
            "HomeBulletin", "עלון יומי", "גליון יומי אצלכם בתיבה",
            ShellRoute.ScaffoldDestination.BULLETIN, HomeIcon.Document,
            semanticDescription = "עלון יומי - גליון יומי אצלכם בתיבה", headingSizeSp = 23, bright = true,
        ),
        Tile(
            "HomeContact", "יצירת קשר", "רעיונות, שאלות ומשוב",
            ShellRoute.ScaffoldDestination.CONTACT, HomeIcon.Mail,
            semanticDescription = "יצירת קשר עם צוות המיזם", headingSizeSp = 22, bright = true,
        ),
        Tile(
            "HomeDonations", "תרומות", "תמיכה בתוכנית",
            ShellRoute.ScaffoldDestination.DONATIONS, HomeIcon.Heart,
            semanticDescription = "תרומות - תמיכה במיזם", headingSizeSp = 23,
        ),
        Tile(
            "HomeTerms", "תנאי שימוש ופרטיות", "",
            ShellRoute.ScaffoldDestination.TERMS, HomeIcon.Gavel,
            semanticDescription = "תנאי שימוש ופרטיות", headingSizeSp = 21,
        ),
    )
}
