package com.tanah.daily929.dev.contract

import org.junit.Assert.assertEquals
import org.junit.Test

class LegacyPreferenceParserTest {
    @Test
    fun `parseBookmarkedPerakim reads the legacy integer array`() {
        assertEquals(setOf(1, 2, 3), LegacyPreferenceParser.parseBookmarkedPerakim("[1,2,3]"))
        assertEquals(setOf(1, 3), LegacyPreferenceParser.parseBookmarkedPerakim("[3,1,3]"))
    }

    @Test
    fun `parseBookmarkedPerakim resets missing null or corrupt values to empty`() {
        for (raw in listOf(null, "", "null", "{{{not-json", "{\"ids\":[1]}", "[\"1\"]", "[1,null]")) {
            assertEquals(raw ?: "null", emptySet<Int>(), LegacyPreferenceParser.parseBookmarkedPerakim(raw))
        }
    }

    @Test
    fun `parseBookmarkedPerekNames trims names and drops blank orphan or null entries`() {
        val names = LegacyPreferenceParser.parseBookmarkedPerekNames(
            raw = """{"2":"  ההתחלה  ","3":"   ","4":"יתומה","5":null}""",
            bookmarkedPerakim = setOf(2, 3, 5),
        )

        assertEquals(mapOf(2 to "ההתחלה"), names)
    }

    @Test
    fun `parseBookmarkedPerekNames resets corrupt or wrong typed values without touching ids`() {
        for (raw in listOf("{{{not-json", "[1,2]", "{\"2\":4}", "{\"x\":\"name\"}")) {
            assertEquals(raw, emptyMap<Int, String>(), LegacyPreferenceParser.parseBookmarkedPerekNames(raw, setOf(2)))
        }
        assertEquals(setOf(2), LegacyPreferenceParser.parseBookmarkedPerakim("[2]"))
    }

    @Test
    fun `parseBookmarkedPerekNames accepts the empty object and null document shapes`() {
        assertEquals(emptyMap<Int, String>(), LegacyPreferenceParser.parseBookmarkedPerekNames("{}", setOf(2)))
        assertEquals(emptyMap<Int, String>(), LegacyPreferenceParser.parseBookmarkedPerekNames("null", setOf(2)))
    }

    @Test
    fun `preference keys remain the durable MAUI names`() {
        assertEquals("bookmarkedPerakim", LegacyPreferenceParser.BOOKMARKED_PERAKIM_KEY)
        assertEquals("bookmarkedPerekNames", LegacyPreferenceParser.BOOKMARKED_PEREK_NAMES_KEY)
    }
}
