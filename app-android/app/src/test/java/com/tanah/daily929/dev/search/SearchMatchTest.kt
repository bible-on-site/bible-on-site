package com.tanah.daily929.dev.search

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Host coverage of normalized search-match location: exact note identity,
 * duplicate rows, niqqud/quote projection and the whole-word/substring/fuzzy
 * fallback ordering of the reference.
 */
internal class SearchMatchTest {
    @Test
    fun `whole word phrase location uses normalized offsets`() {
        val normalized = SearchText.normalize("דבור בראשית ברא אלהים")

        assertEquals(SearchMatchSpan(5, 10), SearchMatch.locateInNormalized(normalized, "בראשית ברא"))
    }

    @Test
    fun `substring and fuzzy token fallbacks locate the earliest scoring word`() {
        val normalized = SearchText.normalize("אמר בראשית")

        assertEquals(SearchMatchSpan(5, 3), SearchMatch.locateInNormalized(normalized, "ראש"))
        assertEquals(SearchMatchSpan(4, 6), SearchMatch.locateInNormalized(normalized, "בראשים"))
    }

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

    @Test
    fun `article excerpt anchors the correct occurrence and degrades exactly`() {
        val later = SearchMatch.locateByExcerptNormalized(
            normalized = "בראשית נאמר ראשון ואחר כך בראשית נאמר שני",
            excerpt = "ואחר כך בראשית נאמר שני",
            query = "בראשית",
        )
        assertEquals(SearchMatchSpan(26, 6), later)

        val semanticPositionOnly = SearchMatch.locateByExcerptNormalized(
            normalized = "אחד בראשית ברא אלהים",
            excerpt = "ברא אלהים",
            query = "שמיים",
        )
        assertEquals(SearchMatchSpan(11, 0), semanticPositionOnly)

        val staleWindow = SearchMatch.locateByExcerptNormalized(
            normalized = "בראשית ברא אלהים",
            excerpt = "חלון שאינו קיים",
            query = "אלהים",
        )
        assertEquals(SearchMatchSpan(11, 5), staleWindow)
    }

    @Test
    fun `raw projection expands over combining marks and skips erased quotes`() {
        val marked = SearchMatch.toRawRange("בְּרֵאשִׁית בָּרָא", SearchMatchSpan(7, 3))
        assertEquals("בָּרָא", "בְּרֵאשִׁית בָּרָא".substring(marked.first, marked.second))

        val quoted = SearchMatch.toRawRange("שליט\"א", SearchMatchSpan(4, 1))
        assertEquals("א", "שליט\"א".substring(quoted.first, quoted.second))
    }

    @Test
    fun `raw projection handles surrogate pairs per unit`() {
        val (start, _) = SearchMatch.toRawRange("א𝐀ב", SearchMatchSpan(2, 1))

        assertEquals(3, start)
    }

    @Test
    fun `normalized map drops a trailing collapsed separator`() {
        assertEquals(listOf(0, 1), SearchMatch.normalizedMap("ab/"))
    }

    private companion object {
        const val MATCHED_NOTE = "בראשית נוסף"
        const val QUERY_BERESHIT = "בראשית"
    }
}
