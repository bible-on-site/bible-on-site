package com.tanah.daily929.dev.search

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Normalization, scoring, token-distance and HTML plain-text coverage of the shared search dialect. */
internal class SearchTextTest {
    @Test
    fun `normalization strips teamim punctuation quotes and spacing combining marks`() {
        assertEquals(BERESHIT_BERA, SearchText.normalize("בְּרֵאשִׁית־בָּרָא"))
        assertEquals("שמואל ב ה ו", SearchText.normalize("שמואל ב, ה׳ ו״"))
        assertEquals("תנך בראשית", SearchText.normalize("תנ״ך - בראשית"))
        assertEquals("क", SearchText.normalize("का"))
    }

    @Test
    fun `score ranks exact phrase token prefix and fuzzy tiers`() {
        assertEquals(110, SearchText.scoreNormalized(BERESHIT_WORD, BERESHIT_WORD))
        assertEquals(100, SearchText.scoreNormalized(BERESHIT_BERA, BERESHIT_WORD))
        assertEquals(90, SearchText.scoreNormalized("אמר בראשית", "בראשית אמר"))
        assertEquals(80, SearchText.scoreNormalized("אמר בראשיתו שלום", "בראשית שלום"))
        assertEquals(60, SearchText.scoreNormalized("אמר בראשיט שלום", "בראשית שלום"))
        assertEquals(0, SearchText.scoreNormalized("משה", "דוד"))
    }

    @Test
    fun `every query term must score for token fallback`() {
        assertEquals(0, SearchText.scoreNormalized(BERESHIT_BERA, "בראשית דוד"))
        assertTrue(SearchText.scoreNormalized(BERESHIT_BERA, BERESHIT_BERA) > 0)
    }

    @Test
    fun `spelling budgets and bounded distance match the reference tiers`() {
        assertEquals(0, SearchText.maxEdits("אבג"))
        assertEquals(1, SearchText.maxEdits("אבגד"))
        assertEquals(2, SearchText.maxEdits("אבגדהוזח"))
        assertEquals(1, SearchText.distance(BERESHIT_WORD, "בראשיט", 1))
        assertEquals(2, SearchText.distance(BERESHIT_WORD, "בראשט", 1))
    }

    @Test
    fun `plain text drops hidden html entities and joins block boundaries`() {
        assertEquals(
            "בריאה",
            SearchPlainText.extract("<script>hidden</script><style>hidden</style><p>בריאה</p>"),
        )
        assertEquals("בריאת העולם", SearchPlainText.extract("<p>בריאת</p><p>העולם</p>"))
        assertEquals("בריאה & אור", SearchPlainText.extract("בריאה &amp; אור"))
    }

    private companion object {
        const val BERESHIT_WORD = "בראשית"
        const val BERESHIT_BERA = "בראשית ברא"
    }
}
