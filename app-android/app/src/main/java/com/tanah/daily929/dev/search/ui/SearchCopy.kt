package com.tanah.daily929.dev.search.ui

/**
 * Exact Hebrew copy inventory of the unified search surface — every string
 * mirrors the reference FloatingSearchBar verbatim, because copy drift in a
 * user-facing surface is a spec violation rather than a style choice.
 */
object SearchCopy {
    /** Input placeholder. */
    const val PLACEHOLDER = "חיפוש"

    /** Kinds filter chip. */
    const val KINDS_CHIP = "מה לחפש"

    /** Books filter chip. */
    const val BOOKS_CHIP = "היכן לחפש"

    /** Options filter chip. */
    const val OPTIONS_CHIP = "הגדרות נוספות"

    /** Clear-all-filters chip. */
    const val CLEAR_ALL = "נקה הכל"

    /** Relevance sort label. */
    const val SORT_RELEVANCE = "הכי רלוונטי"

    /** Generation sort label. */
    const val SORT_GENERATION = "לפי סדר הדורות"

    /** Sort sheet title. */
    const val SORT_SHEET_TITLE = "סדר התוצאות"

    /** Loading status. */
    const val SEARCHING = "מחפש..."

    /** History section status. */
    const val RECENT_SEARCHES = "חיפושים אחרונים"

    /** Empty-results status. */
    const val NO_RESULTS = "לא נמצאו תוצאות"
    const val LOAD_MORE = "טעינת תוצאות נוספות"

    /** Empty-history label. */
    const val NO_RECENT = "עדיין אין חיפושים אחרונים"

    /** Perushim download link. */
    const val DOWNLOAD_PERUSHIM_LINK = "הורדת חבילת הפירושים"

    /** Result-limit picker label. */
    const val MAX_RESULTS = "מספר תוצאות מרבי"

    /** Select-all row. */
    const val SELECT_ALL = "בחר הכל"

    /** Close-search accessibility description. */
    const val CLOSE_SEARCH = "סגירת החיפוש"

    /** Clear-input accessibility description. */
    const val CLEAR_SEARCH = "ניקוי החיפוש"

    /** Close-sheet accessibility description. */
    const val CLOSE_SETTINGS = "סגירת ההגדרות"

    /** Torah group header. */
    const val GROUP_TORAH = "תורה"

    /** Neviim group header. */
    const val GROUP_NEVIIM = "נביאים"

    /** Ketuvim group header. */
    const val GROUP_KETUVIM = "כתובים"

    /** Results-count status — `{count} תוצאות` in the reference. */
    fun resultsCount(count: Int): String = "$count תוצאות"
}
