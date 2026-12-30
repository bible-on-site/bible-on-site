package com.tanah.daily929.dev.search

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Host coverage of exact note-identity anchoring in joined commentary:
 * duplicate rows, ordinal identity, semantic identity and the fallback ordering.
 */
internal class SearchNoteMatchTest {
    @Test
    fun `joined notes target the matched note rather than the first query hit`() {
        val notes = listOf("ראו בראשית כאן", MATCHED_NOTE)

        assertEquals(
            SearchMatchSpan(15, 6),
            SearchMatch.locateInJoinedNotes(notes, MATCHED_NOTE, QUERY_BERESHIT),
        )
    }

    @Test
    fun `note index breaks exact duplicate note ties at the indexed row`() {
        val notes = listOf(MATCHED_NOTE, MATCHED_NOTE)

        assertEquals(
            SearchMatchSpan(12, 6),
            SearchMatch.locateInJoinedNotes(notes, MATCHED_NOTE, QUERY_BERESHIT, noteOrdinal = 1),
        )
    }

    @Test
    fun `note ordinal alone restores exact identity when the indexed body was not retained`() {
        val notes = listOf(MATCHED_NOTE, MATCHED_NOTE)

        assertEquals(
            SearchMatchSpan(12, 6),
            SearchMatch.locateInJoinedNotes(notes, "", QUERY_BERESHIT, noteOrdinal = 1),
        )
    }

    @Test
    fun `semantic note identity anchors a zero length position`() {
        val notes = listOf("הערה ראשונה", "הערה שנייה")

        assertEquals(
            SearchMatchSpan(12, 0),
            SearchMatch.locateInJoinedNotes(notes, "הערה שנייה", "מונח נדיר"),
        )
    }

    @Test
    fun `missing identity falls back to query location`() {
        val notes = listOf("ראו בראשית כאן", MATCHED_NOTE)

        assertEquals(
            SearchMatchSpan(4, 6),
            SearchMatch.locateInJoinedNotes(notes, "טקסט שאינו בפירוש", QUERY_BERESHIT),
        )
        assertNull(SearchMatch.locateInJoinedNotes(notes, "", "מונח נדיר"))
    }

    private companion object {
        const val MATCHED_NOTE = "בראשית נוסף"
        const val QUERY_BERESHIT = "בראשית"
    }
}
