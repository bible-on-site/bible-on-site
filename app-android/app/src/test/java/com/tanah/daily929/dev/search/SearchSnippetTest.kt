package com.tanah.daily929.dev.search

import org.junit.Assert.assertEquals
import org.junit.Test

/** Snippet extraction and highlight-window coverage of the reference `<b>` contract. */
internal class SearchSnippetTest {
    @Test
    fun `exact occurrences render bold inside the original text`() {
        assertEquals(
            "abc <b>בראשית</b> def",
            SearchSnippet.snippet("abc בראשית def", BERESHIT_QUERY),
        )
    }

    @Test
    fun `word level fuzzy matches highlight the complete rendered word`() {
        assertEquals(
            "אמר <b>בראשית</b>",
            SearchSnippet.snippet("אמר בראשית", "בראשים"),
        )
    }

    @Test
    fun `html content is escaped before highlight markup is added`() {
        assertEquals(
            "2 &amp; 3 &quot;quote&quot; <b>בראשית</b>",
            SearchSnippet.snippet("2 & 3 \"quote\" בראשית", BERESHIT_QUERY),
        )
    }

    @Test
    fun `long text clips twenty characters around the first match`() {
        val prefix = "א".repeat(30)
        val suffix = "ב".repeat(30)

        val snippet = SearchSnippet.snippet(prefix + BERESHIT_QUERY + suffix, BERESHIT_QUERY)

        assertEquals("..." + "א".repeat(20) + "<b>בראשית</b>" + "ב".repeat(20) + "...", snippet)
    }

    @Test
    fun `no match clips the first fifty characters without highlight markup`() {
        val snippet = SearchSnippet.snippet("א".repeat(60), BERESHIT_QUERY)

        assertEquals("א".repeat(50) + "...", snippet)
    }

    private companion object {
        const val BERESHIT_QUERY = "בראשית"
    }
}
