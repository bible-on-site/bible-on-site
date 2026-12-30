package com.tanah.daily929.dev.search

import org.junit.Assert.assertEquals
import org.junit.Test

/** Pure chip-summary contract of the reference `SearchSelectionSummary`. */
internal class SearchSelectionSummaryTest {
    /** Default copy survives until the first explicit selection. */
    @Test
    fun `default copy survives non explicit selection`() {
        assertEquals(
            DEFAULT_TEXT,
            SearchSelectionSummary.describe(listOf("מסך"), DEFAULT_TEXT, explicitSelection = false),
        )
    }

    /** None, one and many selections use the exact reference spellings. */
    @Test
    fun `explicit selection summarizes none one and many`() {
        assertEquals("ללא בחירה", SearchSelectionSummary.describe(emptyList(), DEFAULT_TEXT, true))
        assertEquals("מסך", SearchSelectionSummary.describe(listOf("מסך"), DEFAULT_TEXT, true))
        assertEquals("מסך +2", SearchSelectionSummary.describe(listOf("מסך", "רב", "פרק"), DEFAULT_TEXT, true))
    }

    /** An exact complete sefer group collapses to its group header. */
    @Test
    fun `books collapse an exact complete group to its header`() {
        val torah = (1..5).map { it to "ספר $it" }
        val groups = listOf(
            "תורה" to (1..5),
            "נביאים" to (6..24),
            "כתובים" to (25..35),
        )
        assertEquals("תורה", SearchSelectionSummary.books(torah, explicitSelection = true, groups = groups))
        assertEquals(
            "ספר 1 +4",
            SearchSelectionSummary.books(torah, explicitSelection = true, groups = emptyList()),
        )
    }

    /** A partial group remains a first-plus-count selection rather than borrowing the group header. */
    @Test
    fun `books do not collapse a partial group`() {
        val partialTorah = (1..4).map { it to "ספר $it" }
        val groups = listOf("תורה" to (1..5))
        assertEquals(
            "ספר 1 +3",
            SearchSelectionSummary.books(partialTorah, explicitSelection = true, groups = groups),
        )
    }

    private companion object {
        const val DEFAULT_TEXT = "מה לחפש"
    }
}
