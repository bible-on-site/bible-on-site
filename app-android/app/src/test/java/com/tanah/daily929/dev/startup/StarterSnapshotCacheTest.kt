package com.tanah.daily929.dev.startup

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The starter snapshot cache contract — tolerant parse, cache-miss degradation. */
class StarterSnapshotCacheTest {

    /** A PascalCase written cache parses. */
    @Test
    fun `a PascalCase written cache parses`() {
        val snapshot = StarterSnapshotCache.parse("""{"Starter":{"PerekArticlesCounters":[3,0,7]}}""")
        assertEquals(3, snapshot?.articleCount(1))
        assertEquals(0, snapshot?.articleCount(2))
        assertEquals(7, snapshot?.articleCount(3))
        assertNull(snapshot?.articleCount(4))
    }

    /** A camelCase wire-shaped cache parses. */
    @Test
    fun `a camelCase wire-shaped cache parses`() {
        val snapshot = StarterSnapshotCache.parse("""{"starter":{"perekArticlesCounters":[1,2]}}""")
        assertEquals(1, snapshot?.articleCount(1))
    }

    /** Corrupt payloads degrade to cache-miss. */
    @Test
    fun `corrupt payloads degrade to cache-miss`() {
        assertNull(StarterSnapshotCache.parse("not json"))
        assertNull(StarterSnapshotCache.parse("""{"Starter":{}}"""))
        assertNull(StarterSnapshotCache.parse("""{}"""))
        assertNull(StarterSnapshotCache.parse(""))
    }

    /** Author rows round-trip in the written cache and tolerate camelCase wire input. */
    @Test
    fun `author rows round-trip and malformed rows drop independently`() {
        val rendered = StarterSnapshotCache.render(
            StarterSnapshotCache.StarterSnapshot(
                perekArticlesCounters = listOf(3),
                authors = listOf(StarterSnapshotCache.CachedAuthor(7, AUTHOR_NAME, AUTHOR_DETAILS)),
            ),
        )
        val parsed = StarterSnapshotCache.parse(rendered)

        assertEquals(1, parsed?.authors?.size)
        assertEquals(7, parsed?.authors?.first()?.id)
        assertEquals(AUTHOR_NAME, parsed?.authors?.first()?.name)
        assertEquals(AUTHOR_DETAILS, parsed?.authors?.first()?.details)

        val wirePayload = """
            {"starter":{"perekArticlesCounters":[1],
            "authors":[{"id":8,"name":"wire","details":"bio"},{"id":"bad"}]}}
        """.trimIndent()
        val wire = StarterSnapshotCache.parse(wirePayload)
        assertEquals(listOf(8), wire?.authors?.map { it.id })
    }

    /** Refreshing lazy author rows preserves starter sections the offline-shell model does not consume yet. */
    @Test
    fun `refreshing authors preserves unconsumed starter payload sections`() {
        val existing = """
            {"starter":{"revision":9,"articles":[{"id":1}],
            "perekArticlesCounters":[8],"futureSection":{"x":1}},"futureRoot":true}
        """.trimIndent()
        val refreshed = StarterSnapshotCache.renderPreservingUnknownFields(
            existing,
            StarterSnapshotCache.StarterSnapshot(
                perekArticlesCounters = listOf(3),
                authors = listOf(StarterSnapshotCache.CachedAuthor(7, AUTHOR_NAME, AUTHOR_DETAILS)),
            ),
        )

        val root = Json.parseToJsonElement(refreshed).jsonObject
        val starter = root.getValue("starter").jsonObject
        assertEquals(9, starter.getValue("revision").jsonPrimitive.intOrNull)
        assertEquals(1, starter.getValue("articles").jsonArray.size)
        assertEquals(3, starter.getValue("perekArticlesCounters").jsonArray.single().jsonPrimitive.intOrNull)
        assertEquals(1, starter.getValue("futureSection").jsonObject.getValue("x").jsonPrimitive.intOrNull)
        assertEquals(
            AUTHOR_NAME,
            starter.getValue("authors").jsonArray.single().jsonObject.getValue("Name").jsonPrimitive.content,
        )
        assertEquals(true, root.getValue("futureRoot").jsonPrimitive.content.toBoolean())
    }

    /** Counters index by 1-based perek id. */
    @Test
    fun `counters index by 1-based perek id`() {
        val counters = (1..929).toList()
        val payload = counters.joinToString(",", """{"Starter":{"PerekArticlesCounters":[""", "]}}")
        val snapshot = StarterSnapshotCache.parse(payload)
        assertEquals(929, snapshot?.articleCount(929))
        assertEquals(1, snapshot?.articleCount(1))
    }

    private companion object {
        const val AUTHOR_NAME = "author"
        const val AUTHOR_DETAILS = "details"
    }
}
