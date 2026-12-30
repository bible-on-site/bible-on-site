package com.tanah.daily929.dev.search.ui

import com.tanah.daily929.dev.search.SearchKind
import com.tanah.daily929.dev.search.SearchSort
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Versioned search-session codec coverage — round trip plus atomic corruption discard. */
internal class SearchSessionSnapshotTest {
    /** Query, kinds, sefarim, ordering and limit round-trip exactly, including Hebrew and punctuation. */
    @Test
    fun `session round trips exactly`() {
        val session = SearchSessionSnapshot(
            query = "בראשית ל ו-ח",
            kinds = setOf(SearchKind.PASUK, SearchKind.PERUSH),
            sefarim = setOf(1, 35),
            sorting = SearchSort.GENERATION,
            resultsLimit = 25,
            visibleCount = 50,
        )

        assertEquals(session, SearchSessionSnapshotCodec.deserialize(SearchSessionSnapshotCodec.serialize(session)))
    }

    @Test
    fun `restored window grows from the saved visible count by the original page size`() {
        val session = checkNotNull(SearchSessionSnapshotCodec.deserialize(sessionJson(FIELD_VISIBLE_COUNT to "30")))
        val window = SearchResultWindow.start(session.resultsLimit, session.visibleCount)
        assertEquals(30, window.size)
        assertEquals(40, window.grow(50).size)
        assertEquals(10, SearchResultWindow.start(session.resultsLimit).size)
    }

    @Test
    fun `legacy payload without a visible count restores the first page`() {
        assertEquals(25, SearchSessionSnapshotCodec.deserialize(sessionJson(FIELD_RESULTS_LIMIT to "25"))?.visibleCount)
    }

    /** Empty explicit selections are valid user state rather than corruption. */
    @Test
    fun `empty explicit selections round trip`() {
        val session = SearchSessionSnapshot(
            query = "",
            kinds = emptySet(),
            sefarim = emptySet(),
            sorting = SearchSort.RELEVANCE,
            resultsLimit = 10,
        )

        assertEquals(session, SearchSessionSnapshotCodec.deserialize(SearchSessionSnapshotCodec.serialize(session)))
    }

    /** Version mismatch, malformed JSON, unknown kinds and out-of-range inputs discard atomically. */
    @Test
    fun `corrupt payloads restore nothing`() {
        assertNull(SearchSessionSnapshotCodec.deserialize(null))
        assertNull(SearchSessionSnapshotCodec.deserialize("not json"))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(FIELD_VERSION to "2")))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(FIELD_KINDS to """["BOGUS"]""")))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(FIELD_SEFARIM to "[36]")))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(FIELD_RESULTS_LIMIT to "51")))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(FIELD_VERSION to "\"1\"")))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(FIELD_QUERY to null)))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(FIELD_KINDS to """["PASUK","PASUK"]""")))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(FIELD_SEFARIM to """["1"]""")))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(FIELD_SORTING to "\"BOGUS\"")))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(FIELD_QUERY to "1")))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(FIELD_VISIBLE_COUNT to "9")))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(FIELD_VISIBLE_COUNT to "51")))
    }

    private companion object {
        private const val FIELD_VERSION = "v"
        private const val FIELD_QUERY = "query"
        private const val FIELD_KINDS = "kinds"
        private const val FIELD_SEFARIM = "sefarim"
        private const val FIELD_SORTING = "sorting"
        private const val FIELD_RESULTS_LIMIT = "resultsLimit"
        private const val FIELD_VISIBLE_COUNT = "visibleCount"
    }

    /** Compact schema fixture — each corruption case overrides exactly one JSON field fragment. */
    private fun sessionJson(vararg overrides: Pair<String, String?>): String {
        val defaults = linkedMapOf(
            "v" to "1",
            "query" to "\"\"",
            "kinds" to "[]",
            "sefarim" to "[]",
            "sorting" to "\"RELEVANCE\"",
            "resultsLimit" to "10",
        )
        for ((key, value) in overrides) {
            if (value == null) {
                defaults.remove(key)
            } else {
                defaults[key] = value
            }
        }
        return defaults.entries.joinToString(separator = ",", prefix = "{", postfix = "}") { (key, value) ->
            "\"$key\":$value"
        }
    }
}
