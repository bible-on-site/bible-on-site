package com.tanah.daily929.dev.search.ui

import androidx.compose.ui.state.ToggleableState
import com.tanah.daily929.dev.search.SearchFilterState
import com.tanah.daily929.dev.search.SearchKind
import org.junit.Assert.assertEquals
import org.junit.Test

/** Pure filter-sheet derivations and migration-critical automation spellings. */
internal class SearchFilterSheetLogicTest {
    /** Parent rows derive none, all and partial exactly like the reference tri-state box. */
    @Test
    fun `tri state derives none all and partial`() {
        assertEquals(ToggleableState.Off, deriveTriState(0, 7))
        assertEquals(ToggleableState.On, deriveTriState(7, 7))
        assertEquals(ToggleableState.Indeterminate, deriveTriState(3, 7))
        assertEquals(ToggleableState.Off, deriveTriState(0, 0))
    }

    /** The books chip counts only enabled sefarim and never invents names the catalog cannot supply. */
    @Test
    fun `selected book pairs filter disabled and unnamed sefarim`() {
        val filters = SearchFilterState()
        filters.setSeferEnabled(1, false)
        filters.setSeferEnabled(35, false)

        val pairs = selectedBookPairs(filters) { seferId -> if (seferId == 2) "שמות" else null }

        assertEquals(listOf(2 to "שמות"), pairs)
    }

    /** Kind automation names keep the reference Pascal-case enum spelling inside production resource ids. */
    @Test
    fun `kind automation names use reference spelling and production prefix`() {
        assertEquals("com.tanah.daily929:id/SearchKindPasuk", SearchAutomation.kind(SearchKind.PASUK))
        assertEquals("com.tanah.daily929:id/SearchKindTanahpedia", SearchAutomation.kind(SearchKind.TANAHPEDIA))
        assertEquals("com.tanah.daily929:id/SearchKindScreen", SearchAutomation.kind(SearchKind.SCREEN))
    }

    /** Book, group, sort and sheet controls keep the exact migrated automation inventory. */
    @Test
    fun `automation inventory uses production resource ids`() {
        assertEquals("com.tanah.daily929:id/PerekSearchInput", SearchAutomation.INPUT)
        assertEquals("com.tanah.daily929:id/SearchBook35", SearchAutomation.book(35))
        assertEquals("com.tanah.daily929:id/SearchGroup3", SearchAutomation.group(3))
        assertEquals("com.tanah.daily929:id/SearchSortGeneration", SearchAutomation.SORT_GENERATION)
        assertEquals("com.tanah.daily929:id/SearchSheetDismissButton", SearchAutomation.SHEET_DISMISS)
        assertEquals("com.tanah.daily929:id/SearchClearAll", SearchAutomation.CLEAR_ALL)
    }
}
