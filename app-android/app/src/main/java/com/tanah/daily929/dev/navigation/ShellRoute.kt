package com.tanah.daily929.dev.navigation

import com.tanah.daily929.dev.reader.model.PasukAnchorProgression

/**
 * The shell's route inventory for the offline shell slice. The home-navigation
 * model is the only navigation model — the legacy flyout is a compile-time
 * rollback the reimplementation deliberately does not carry.
 *
 * Reader routes host the perek reader division; in this slice the reader
 * surface is a scaffold that exercises the restoration/deep-link channel,
 * with rendering arriving in the reader slice.
 */
sealed interface ShellRoute {
    /** Stable route identity used in restoration snapshots — never rename persisted values. */
    val routeName: String

    /** The home screen — the root of the shipping navigation model. */
    data object Home : ShellRoute {
        override val routeName: String = "home"
    }

    /**
     * A perek reader instance. [kind] distinguishes the registered route
     * shapes because back returns to the viewed context: the featured card
     * and calendar/day landings push `calendarReader`, search-result landings
     * push `searchReader`.
     */
    data class PerekReader(
        /** Which registered reader route shape this instance carries. */
        val kind: Kind,
        /** Explicit target perek when navigation carries one, null for preference resolution. */
        val perekId: Int? = null,
        /** Pasuk scroll anchor carried by a deep link, search landing, or live reading position. */
        val pasukNumber: Int? = null,
        /** Article target carried by a deep link. */
        val articleId: Int? = null,
        val segmentStart: Int? = null,
        val segmentEnd: Int? = null,
        /**
         * Live intra-pasuk reading progression in thousandths of the canonical spoken
         * units of [pasukNumber] within one copy, or null for an explicit whole-pasuk landing. This is
         * recreation state only; deep links and search landings never carry it.
         */
        val pasukAnchorFractionMilli: Int? = null,
        /** Zero-based שניים מקרא rendered copy owning the progression, when one was measured. */
        val pasukAnchorCopyIndex: Int? = null,
    ) : ShellRoute {
        init {
            require(
                pasukAnchorFractionMilli == null ||
                    pasukAnchorFractionMilli in 0 until PasukAnchorProgression.FRACTION_SCALE,
            ) {
                "Intra-pasuk route fractions use the half-open range 0..<1000"
            }
            require(pasukAnchorFractionMilli == null || pasukNumber != null) {
                "Intra-pasuk route fractions belong to a pasuk target"
            }
            require(pasukAnchorCopyIndex == null || pasukAnchorCopyIndex >= 0) {
                "Pasuk anchor copies are zero-based"
            }
            require(pasukAnchorCopyIndex == null || pasukAnchorFractionMilli != null) {
                "Pasuk anchor copies belong to measured intra-pasuk progression"
            }
        }

        override val routeName: String = kind.routeName

        /** The registered reader route shapes of the perek division. */
        enum class Kind(
            /** Registered route name in the reference route table. */
            val routeName: String,
        ) {
            /** `calendarReader` — pushed above calendar/home so Back returns to the viewed context. */
            CALENDAR("calendarReader"),

            /** `searchReader` — the search-result landing reader. */
            SEARCH("searchReader"),
        }
    }

    /** The unified search host pushed by the home global-search field. */
    data object HomeSearch : ShellRoute {
        override val routeName: String = "homeSearch"
    }

    /** Encyclopedia category with an optional entity subtype. */
    data class TanahpediaCategory(val entityType: String, val sub: String? = null) : ShellRoute {
        override val routeName: String = "tanahpediaCategory"
    }

    /** Encyclopedia entry whose slug may resolve through an alias. */
    data class TanahpediaEntry(val uniqueName: String) : ShellRoute {
        override val routeName: String = "tanahpediaEntry"
    }

    /** Browse all articles, or restrict by canonical perek and/or author. */
    data class ArticleList(val perekId: Int? = null, val authorId: Int? = null) : ShellRoute {
        override val routeName: String = "articles"
    }

    /** Read one article, optionally landing at a match from search. */
    data class ArticleDetail(
        val articleId: Int,
        val perekId: Int,
        val searchExcerpt: String? = null,
        val searchPhrase: String? = null,
    ) : ShellRoute {
        override val routeName: String = "articleDetail"
    }

    /** The published moed identified by its canonical catalogue slug. */
    data class MoedDetail(val slug: String) : ShellRoute {
        init {
            require(isValidSlug(slug))
        }

        override val routeName: String = ROUTE_NAME

        /** Persisted route identity and canonical slug validation. */
        companion object {
            /** Stable snapshot route name. */
            const val ROUTE_NAME = "moadimDetail"
            private val slugPattern = Regex("[a-zA-Z0-9\u0590-\u05ff]+(?:-[a-zA-Z0-9\u0590-\u05ff]+)*")
            private const val MAX_SLUG_LENGTH = 191

            /** Returns whether [slug] can be used as a canonical route target. */
            fun isValidSlug(slug: String): Boolean = slug.length <= MAX_SLUG_LENGTH && slugPattern.matches(slug)
        }
    }

    /** A special-day tiqqun reader identified by the slug shared with the website. */
    data class TiqqunOccasionReader(val slug: String) : ShellRoute {
        init {
            require(isValidSlug(slug))
        }

        override val routeName: String = ROUTE_NAME

        /** Persisted route identity and canonical slug validation. */
        companion object {
            /** Stable snapshot route name. */
            const val ROUTE_NAME = "tiqqunOccasionReader"
            private val slugPattern = Regex("[a-zA-Z0-9\u0590-\u05ff]+(?:-[a-zA-Z0-9\u0590-\u05ff]+)*")
            private const val MAX_SLUG_LENGTH = 191

            /** Returns whether [slug] can be used as a canonical route target. */
            fun isValidSlug(slug: String): Boolean = slug.length <= MAX_SLUG_LENGTH && slugPattern.matches(slug)
        }
    }

    /** Scaffold tile destinations — content arrives with their feature slices. */
    enum class ScaffoldDestination(
        /** Stable route identity used in restoration snapshots. */
        val routeName: String,
    ) {
        /** לוח לימוד יומי — the learning calendar. */
        LEARNING_CALENDAR("learningCalendar"),

        /** פרשה על הפרק — the parasha list. */
        PARASHA_LIST("parashaList"),

        /** מסורה על הפרק — the masora reader, visible only with the preference on. */
        MASORA("masora"),

        /** מועדים על הפרק — the moadim list. */
        MOADIM_LIST("moadimList"),

        /** תנכפדיה — the Tanahpedia surface. */
        TANAHPEDIA("tanahpedia"),

        /** הרבנים הכותבים — the authors surface. */
        AUTHORS("authors"),

        /** עלון יומי — the daily bulletin. */
        BULLETIN("bulletin"),

        /** יצירת קשר — the contact page. */
        CONTACT("contact"),

        /** תרומות — the donations page. */
        DONATIONS("donations"),

        /** תנאי שימוש ופרטיות — the terms page. */
        TERMS("terms"),

        /** העדפות — the preferences overview. */
        PREFERENCES("preferences"),

        /** סימניות — saved perakim management. */
        BOOKMARKS("bookmarks"),
    }

    /** A scaffold destination instance. */
    data class Scaffold(
        /** Which scaffold destination this instance carries. */
        val destination: ScaffoldDestination,
    ) : ShellRoute {
        override val routeName: String = destination.routeName
    }

    /**
     * Native `פרשה על הפרק` reader route. An explicit [unitId] wins; otherwise
     * [perekId] targets the unit containing that perek's first pasuk, and a
     * route without either target resolves the last-learnt resume unit.
     */
    data class ParashaReader(
        /** Canonical parasha unit id (1..54), or null for target resolution. */
        val unitId: Int? = null,
        /** Canonical perek whose first pasuk selects the unit, or null. */
        val perekId: Int? = null,
    ) : ShellRoute {
        override val routeName: String = ROUTE_NAME

        /** Route-name constant shared with restoration snapshot codecs. */
        companion object {
            /** Stable restoration route name for parasha reader entries. */
            const val ROUTE_NAME = "parashaReader"
        }
    }
}
