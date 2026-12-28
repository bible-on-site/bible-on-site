package com.tanah.daily929.dev.search.ui

import com.tanah.daily929.dev.search.SearchKind

/**
 * Stable production-spelled UiAutomator resource ids of the unified search
 * surface. Compose test tags become resource ids only when a containing
 * semantics node opts in with `testTagsAsResourceId`; these constants already
 * carry the production package prefix, matching the migrated MAUI contract.
 */
object SearchAutomation {
    private const val PREFIX = "com.tanah.daily929:id/"

    const val INPUT = PREFIX + "PerekSearchInput"
    const val PANEL = PREFIX + "SearchPanel"
    const val CLEAR_BUTTON = PREFIX + "ClearSearchButton"
    const val NAVIGATION_BUTTON = PREFIX + "SearchNavigationButton"
    const val RESULTS = PREFIX + "SearchResults"
    const val LOAD_MORE = PREFIX + "SearchLoadMoreButton"
    const val RESULT_TITLE = PREFIX + "SearchResultTitle"
    const val RESULT_BADGE = PREFIX + "SearchResultReadingTimeBadge"
    const val RECENT = PREFIX + "RecentSearches"
    const val RECENT_PHRASE = PREFIX + "RecentSearchPhrase"
    const val STATUS = PREFIX + "SearchStatus"
    const val KINDS_TAB = PREFIX + "SearchKindsTab"
    const val BOOKS_TAB = PREFIX + "SearchBooksTab"
    const val OPTIONS_TAB = PREFIX + "SearchOptionsTab"
    const val KINDS_SUMMARY = PREFIX + "SearchKindsSummary"
    const val BOOKS_SUMMARY = PREFIX + "SearchBooksSummary"
    const val OPTIONS_SUMMARY = PREFIX + "SearchOptionsSummary"
    const val CLEAR_ALL = PREFIX + "SearchClearAll"
    const val FILTER_CHIPS = PREFIX + "SearchFilterChips"
    const val SORT_BUTTON = PREFIX + "SearchSortButton"
    const val SORT_RELEVANCE = PREFIX + "SearchSortRelevance"
    const val SORT_GENERATION = PREFIX + "SearchSortGeneration"
    const val SHEET = PREFIX + "SearchSheet"
    const val SHEET_TITLE = PREFIX + "SearchSheetTitle"
    const val SHEET_DISMISS = PREFIX + "SearchSheetDismissButton"
    const val DOWNLOAD_LINK = PREFIX + "DownloadPerushimLink"
    const val LIMIT_PICKER = PREFIX + "SearchLimitPicker"
    const val KINDS_SELECT_ALL = PREFIX + "SearchKindsSelectAll"
    const val BOOKS_SELECT_ALL = PREFIX + "SearchBooksSelectAll"

    /** One kind row's exact reference automation id (`SearchKindPasuk`, not the Kotlin uppercase enum spelling). */
    fun kind(kind: SearchKind): String = PREFIX + "SearchKind" + when (kind) {
        SearchKind.AUTHOR -> "Author"
        SearchKind.PASUK -> "Pasuk"
        SearchKind.PERUSH -> "Perush"
        SearchKind.PEREK -> "Perek"
        SearchKind.ARTICLES -> "Articles"
        SearchKind.TANAHPEDIA -> "Tanahpedia"
        SearchKind.SCREEN -> "Screen"
    }

    /** One sefer row's exact reference automation id. */
    fun book(seferId: Int): String = PREFIX + "SearchBook$seferId"

    /** One group master row's exact reference automation id. */
    fun group(groupKey: Int): String = PREFIX + "SearchGroup$groupKey"
}
