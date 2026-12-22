package com.tanah.daily929.dev.contract

import org.junit.Assert.assertEquals
import org.junit.Test

/** Boundary coverage for the durable MAUI bookmark JSON shapes. */
class LegacyPreferenceParserTest {
    /** Verifies integer-array decoding and duplicate id canonicalization. */
    @Test
    fun `parseBookmarkedPerakim reads the legacy integer array`() {
        assertEquals(setOf(1, 2, 3), LegacyPreferenceParser.parseBookmarkedPerakim("[1,2,3]"))
        assertEquals(setOf(1, 3), LegacyPreferenceParser.parseBookmarkedPerakim("[3,1,3]"))
        assertEquals(setOf(0), LegacyPreferenceParser.parseBookmarkedPerakim("[-0]"))
    }

    /** Verifies that missing, null, malformed, and wrong-typed arrays reset to empty. */
    @Test
    fun `parseBookmarkedPerakim resets missing null or corrupt values to empty`() {
        for (raw in listOf(null, "", "null", "{{{not-json", "{\"ids\":[1]}", "[\"1\"]", "[1,null]")) {
            assertEquals(raw ?: "null", emptySet<Int>(), LegacyPreferenceParser.parseBookmarkedPerakim(raw))
        }
    }

    /** Verifies System.Text.Json integer grammar and 32-bit boundary behavior for array elements. */
    @Test
    fun `parseBookmarkedPerakim resets noncanonical nonintegral and overflowing array elements`() {
        val corruptArrays = listOf(
            "[1.5]",
            "[2147483648]",
            "[-2147483649]",
            "[1,02]",
            "[01]",
            "[+1]",
            "[1,2e1]",
            "[1,2.0]",
        )
        for (raw in corruptArrays) {
            assertEquals(raw, emptySet<Int>(), LegacyPreferenceParser.parseBookmarkedPerakim(raw))
        }
    }

    /** Verifies trimming and removal of blank, orphan, and null custom names. */
    @Test
    fun `parseBookmarkedPerekNames trims names and drops blank orphan or null entries`() {
        val names = LegacyPreferenceParser.parseBookmarkedPerekNames(
            raw = """{"2":"  ההתחלה  ","3":"   ","4":"יתומה","5":null}""",
            bookmarkedPerakim = setOf(2, 3, 5),
        )

        assertEquals(mapOf(2 to "ההתחלה"), names)
    }

    /** Verifies System.Text.Json object-key edges for signed, zero-padded, and whitespace keys. */
    @Test
    fun `parseBookmarkedPerekNames ports integer object key boundary behavior`() {
        assertEquals(
            mapOf(1 to "plus"),
            LegacyPreferenceParser.parseBookmarkedPerekNames("""{"+1":"plus"}""", setOf(1)),
        )
        assertEquals(
            mapOf(1 to "zero-padded"),
            LegacyPreferenceParser.parseBookmarkedPerekNames("""{"01":"zero-padded"}""", setOf(1)),
        )
        assertEquals(
            emptyMap<Int, String>(),
            LegacyPreferenceParser.parseBookmarkedPerekNames("""{" 1":"whitespace"}""", setOf(1)),
        )
        assertEquals(
            emptyMap<Int, String>(),
            LegacyPreferenceParser.parseBookmarkedPerekNames("""{"1e1":"exponent"}""", setOf(1)),
        )
        assertEquals(
            mapOf(0 to "negative zero"),
            LegacyPreferenceParser.parseBookmarkedPerekNames("""{"-0":"negative zero"}""", setOf(0)),
        )
    }

    /** Verifies corrupt name metadata resets without implying bookmark id loss. */
    @Test
    fun `parseBookmarkedPerekNames resets corrupt or wrong typed values without touching ids`() {
        for (raw in listOf("{{{not-json", "[1,2]", """{"2":4}""", """{"x":"name"}""")) {
            assertEquals(raw, emptyMap<Int, String>(), LegacyPreferenceParser.parseBookmarkedPerekNames(raw, setOf(2)))
        }
        assertEquals(setOf(2), LegacyPreferenceParser.parseBookmarkedPerakim("[2]"))
    }

    /** Verifies valid empty and JSON-null name documents. */
    @Test
    fun `parseBookmarkedPerekNames accepts the empty object and null document shapes`() {
        assertEquals(emptyMap<Int, String>(), LegacyPreferenceParser.parseBookmarkedPerekNames("{}", setOf(2)))
        assertEquals(emptyMap<Int, String>(), LegacyPreferenceParser.parseBookmarkedPerekNames("null", setOf(2)))
    }

    /** Pins the durable preference key spellings shared with the MAUI client. */
    @Test
    fun `preference keys remain the durable MAUI names`() {
        assertEquals("bookmarkedPerakim", LegacyPreferenceParser.BOOKMARKED_PERAKIM_KEY)
        assertEquals("bookmarkedPerekNames", LegacyPreferenceParser.BOOKMARKED_PEREK_NAMES_KEY)
    }
}
