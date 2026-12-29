package com.tanah.daily929.dev.search.index

import com.tanah.daily929.dev.search.SearchOrdering
import com.tanah.daily929.dev.search.SearchSort
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Test

internal class SearchIndexRelevanceTest {
    @Test
    fun commentaryGenerationBreaksBm25TiesBeforeLimit() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.UNUSED)
        fixture.writeTanah()
        fixture.writeNotes()
        val delivered = File(fixture.directory, SearchIndexTestText.DELIVERED_FILE)
        SearchIndexFixtures.createDeliveredIndex(
            delivered,
            fingerprints = FixtureFingerprints(versesFingerprint(), notesFingerprint()),
            slimNotes = false,
            notesDocs = listOf(
                FixtureIndexDoc(1, "באר", "באר", FixtureDocLocation(5, 1, 8, 1)),
                FixtureIndexDoc(2, "באר", "באר", FixtureDocLocation(9, 1, 7, 1)),
            ),
        )
        fixture.sources.stagedPath = delivered.absolutePath
        val engine = fixture.engine()
        try {
            assertEquals(8, engine.topCommentary(emptyMap()))
            assertEquals(7, engine.topCommentary(mapOf(7 to 1, 8 to 2)))
        } finally {
            engine.close()
        }
    }

    private fun SearchIndexEngine.topCommentary(commentaryYears: Map<Int, Int>): Int = search(
        "באר",
        searchPasuk = false,
        searchPerush = true,
        selection = SearchIndexSelection(setOf(1), 1, SearchOrdering(SearchSort.RELEVANCE, commentaryYears)),
    ).single().perushId
}
