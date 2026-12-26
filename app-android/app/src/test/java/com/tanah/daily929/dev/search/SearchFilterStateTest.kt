package com.tanah.daily929.dev.search

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Pure filter-state coverage of availability preservation, tri-state inputs, clear-all reset and scope parking. */
internal class SearchFilterStateTest {
    /** Every kind starts selected and unavailable kinds keep that intent while skipped. */
    @Test
    fun `default selects every kind and unavailable toggles preserve stored intent`() {
        val filters = SearchFilterState()
        assertEquals(SearchKind.entries.toSet(), filters.enabledKinds())

        filters.setAvailableKindsEnabled(false) { kind -> kind != SearchKind.ARTICLES }

        assertFalse(filters.isKindEnabled(SearchKind.PASUK))
        assertTrue(filters.isKindEnabled(SearchKind.ARTICLES))
    }

    /** Select-all writes only visible available kinds, even when unavailable kinds are explicitly storable. */
    @Test
    fun `select all writes only visible available kinds`() {
        val filters = SearchFilterState()
        filters.setAvailableKindsEnabled(false) { true }
        filters.setKindEnabled(SearchKind.ARTICLES, true)

        filters.setAvailableKindsEnabled(true) { kind -> kind == SearchKind.PASUK || kind == SearchKind.PERUSH }

        assertTrue(filters.isKindEnabled(SearchKind.PASUK))
        assertTrue(filters.isKindEnabled(SearchKind.PERUSH))
        assertFalse(filters.isKindEnabled(SearchKind.PEREK))
        assertTrue(filters.isKindEnabled(SearchKind.ARTICLES))
        assertEquals(
            AvailableKindSelection(selected = 2, total = 2),
            filters.availableKindSelection { kind -> kind == SearchKind.PASUK || kind == SearchKind.PERUSH },
        )
    }

    /** A scoped surface cannot opt into a kind it does not list, while parking and restore stay exact. */
    @Test
    fun `scope refuses outside opt in and exit restores parked global selection`() {
        val filters = SearchFilterState()
        filters.setKindEnabled(SearchKind.SCREEN, false)
        val parked = filters.enabledKinds()

        filters.scope.enter(listOf(SearchKind.PASUK, SearchKind.PERUSH))
        assertEquals(setOf(SearchKind.PASUK, SearchKind.PERUSH), filters.enabledKinds())
        filters.setKindEnabled(SearchKind.PEREK, true)
        assertFalse(filters.isKindEnabled(SearchKind.PEREK))
        filters.setKindEnabled(SearchKind.PERUSH, false)

        filters.scope.exit()

        assertEquals(parked, filters.enabledKinds())

        filters.scope.enter(listOf(SearchKind.PASUK, SearchKind.PERUSH))
        assertEquals(setOf(SearchKind.PASUK), filters.enabledKinds())
        filters.scope.exit()
    }

    /** An explicitly empty scoped selection is still a remembered user choice, not a first-entry default. */
    @Test
    fun `scope remembers an explicitly empty selection`() {
        val filters = SearchFilterState()
        val parked = filters.enabledKinds()
        val scopedKinds = listOf(SearchKind.PASUK, SearchKind.PERUSH)

        filters.scope.enter(scopedKinds)
        filters.setKindEnabled(SearchKind.PASUK, false)
        filters.setKindEnabled(SearchKind.PERUSH, false)
        filters.scope.exit()
        assertEquals(parked, filters.enabledKinds())

        filters.scope.enter(scopedKinds)

        assertTrue(filters.enabledKinds().isEmpty())
        filters.scope.exit()
    }

    /** Clear-all reset enables local visible kinds and keeps network-backed kinds as an explicit opt-in. */
    @Test
    fun `reset kinds to defaults enables only local visible kinds`() {
        val filters = SearchFilterState()
        filters.setAvailableKindsEnabled(false) { true }
        filters.resetKindsToDefaults()
        assertEquals(
            SearchKind.entries.filter { !it.requiresNetwork() }.toSet(),
            filters.enabledKinds(),
        )

        filters.scope.enter(listOf(SearchKind.PASUK, SearchKind.PERUSH, SearchKind.ARTICLES))
        filters.setAvailableKindsEnabled(false) { true }
        filters.resetKindsToDefaults()
        assertEquals(setOf(SearchKind.PASUK, SearchKind.PERUSH), filters.enabledKinds())
        filters.scope.exit()
    }

    /** Book master state inputs count the exact 35-sefer default range. */
    @Test
    fun `sefer master inputs reflect the exact canonical range`() {
        val filters = SearchFilterState()
        assertEquals(SearchFilterState.LAST_SEFER_ID, filters.selectedSeferCount())
        filters.setSeferEnabled(35, false)
        assertEquals(SearchFilterState.LAST_SEFER_ID - 1, filters.selectedSeferCount())
        filters.setAllSefarimEnabled(false)
        assertEquals(0, filters.selectedSeferCount())
    }
}
