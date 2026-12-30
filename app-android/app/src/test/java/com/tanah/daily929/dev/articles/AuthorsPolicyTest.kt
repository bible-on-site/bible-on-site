package com.tanah.daily929.dev.articles

import com.tanah.daily929.dev.network.ReaderAuthor
import org.junit.Assert.assertEquals
import org.junit.Test

internal class AuthorsPolicyTest {
    private val author = ReaderAuthor(1, 1, "ראש יְשִׁיבָה", "הרב אהרן")

    @Test
    fun `browses authors with articles in Hebrew name order`() {
        val second = ReaderAuthor(2, 2, "", "הרב משה")
        val index = AuthorsIndex(listOf(second, author.copy(articlesCount = 0), author))
        assertEquals(listOf(author, second), index.find(""))
        assertEquals(emptyList<ReaderAuthor>(), AuthorsIndex(emptyList()).find(""))
    }

    @Test
    fun `matches normalized names and details`() {
        val index = AuthorsIndex(listOf(author))
        assertEquals(listOf(author), index.find(AuthorsPolicy.query(" הרב אַהֲרֹן ")))
        assertEquals(listOf(author), index.find(AuthorsPolicy.query("ראש ישיבה")))
        assertEquals(emptyList<ReaderAuthor>(), index.find(AuthorsPolicy.query("משה")))
        assertEquals("", AuthorsPolicy.query("  "))
    }

    @Test
    fun `distinguishes loading failure empty and populated displays`() {
        assertEquals(AuthorsListState.Loading, AuthorsPolicy.state(null, true, ""))
        assertEquals(AuthorsListState.Failed, AuthorsPolicy.state(null, false, ""))
        assertEquals(AuthorsListState.Empty("אין רבנים זמינים כרגע"), AuthorsPolicy.state(emptyList(), false, ""))
        assertEquals(
            AuthorsListState.Empty("לא נמצאו רבנים התואמים את החיפוש"),
            AuthorsPolicy.state(emptyList(), false, "משה"),
        )
        assertEquals(AuthorsListState.Ready(listOf(author)), AuthorsPolicy.state(listOf(author), true, ""))
        assertEquals("מאמר אחד", AuthorsPolicy.countLabel(1))
        assertEquals("3 מאמרים", AuthorsPolicy.countLabel(3))
    }
}
