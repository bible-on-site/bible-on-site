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
        )

        assertEquals(session, SearchSessionSnapshotCodec.deserialize(SearchSessionSnapshotCodec.serialize(session)))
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
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(version = "2")))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(kinds = """["BOGUS"]""")))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(sefarim = "[36]")))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(resultsLimit = "51")))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(version = "\"1\"")))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(query = null)))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(kinds = """["PASUK","PASUK"]""")))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(sefarim = """["1"]""")))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(sorting = "\"BOGUS\"")))
        assertNull(SearchSessionSnapshotCodec.deserialize(sessionJson(query = "1")))
    }

    /** Compact schema fixture — each corruption case overrides exactly one JSON field fragment. */
    private fun sessionJson(
        version: String = "1",
        query: String? = "\"\"",
        kinds: String = "[]",
        sefarim: String = "[]",
        sorting: String = "\"RELEVANCE\"",
        resultsLimit: String = "10",
    ): String {
        val fields = mutableListOf(
            "\"v\":$version",
            "\"kinds\":$kinds",
            "\"sefarim\":$sefarim",
            "\"sorting\":$sorting",
            "\"resultsLimit\":$resultsLimit",
        )
        if (query != null) {
            fields.add(1, "\"query\":$query")
        }
        return fields.joinToString(separator = ",", prefix = "{", postfix = "}")
    }
}
