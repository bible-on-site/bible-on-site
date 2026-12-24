package com.tanah.daily929.dev.startup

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

    /** Counters index by 1-based perek id. */
    @Test
    fun `counters index by 1-based perek id`() {
        val counters = (1..929).toList()
        val payload = counters.joinToString(",", """{"Starter":{"PerekArticlesCounters":[""", "]}}")
        val snapshot = StarterSnapshotCache.parse(payload)
        assertEquals(929, snapshot?.articleCount(929))
        assertEquals(1, snapshot?.articleCount(1))
    }
}
