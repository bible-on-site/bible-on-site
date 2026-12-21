package com.tanah.daily929.dev.migration

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Contract coverage for the first read-only MAUI Android migration slice. */
class LegacyReadingStateMigrationTest {
    /** Verifies scalar reading state, file-backed names, canonicalization, and file precedence. */
    @Test
    fun `read prefers the bookmark names file and preserves scalar reading state`() {
        val state = LegacyReadingStateMigration.read(
            preferences = preferencesXml(),
            bookmarkNamesFileJson = """{"42":"  קובץ  ","3":"יתום"}""",
        )

        assertEquals(1, state.perekToLoad)
        assertEquals(42, state.lastLearntPerek)
        assertEquals(setOf(2, 42), state.bookmarkedPerakim)
        assertEquals(mapOf(42 to "קובץ"), state.bookmarkedPerekNames)
        assertFalse(state.bookmarkNamesRequireFileMigration)
    }

    /** Verifies a preference-only legacy names document is adopted once for file migration. */
    @Test
    fun `read adopts legacy preference names when the file is absent`() {
        val state = LegacyReadingStateMigration.read(
            preferences = preferencesXml(),
            bookmarkNamesFileJson = null,
        )

        assertEquals(mapOf(2 to "מדורת"), state.bookmarkedPerekNames)
        assertTrue(state.bookmarkNamesRequireFileMigration)
    }

    /** Verifies the valid empty migration marker is not repeatedly migrated. */
    @Test
    fun `read treats the empty object marker as already migrated`() {
        val state = LegacyReadingStateMigration.read(
            preferences = preferencesXml(bookmarkNamesPreference = "{}"),
            bookmarkNamesFileJson = null,
        )

        assertEquals(emptyMap<Int, String>(), state.bookmarkedPerekNames)
        assertFalse(state.bookmarkNamesRequireFileMigration)
    }

    /** Verifies missing scalar values use MAUI defaults and the negative last-learnt sentinel. */
    @Test
    fun `read applies absent scalar defaults without inventing user state`() {
        val state = LegacyReadingStateMigration.read(
            preferences = LegacyAndroidSharedPreferences.parse(
                """
                <map>
                    <int name="lastLearntPerek" value="-1" />
                </map>
                """.trimIndent(),
            ),
            bookmarkNamesFileJson = null,
        )

        assertEquals(0, state.perekToLoad)
        assertNull(state.lastLearntPerek)
        assertEquals(emptySet<Int>(), state.bookmarkedPerakim)
        assertEquals(emptyMap<Int, String>(), state.bookmarkedPerekNames)
        assertFalse(state.bookmarkNamesRequireFileMigration)
    }

    /** Verifies MAUI's nonnegative boundary is preserved even though zero is not a valid perek id. */
    @Test
    fun `read preserves the raw zero last learnt boundary used by MAUI`() {
        val state = LegacyReadingStateMigration.read(
            preferences = LegacyAndroidSharedPreferences.parse(
                """<map><int name="lastLearntPerek" value="0" /></map>""",
            ),
            bookmarkNamesFileJson = null,
        )

        assertEquals(0, state.lastLearntPerek)
    }

    /** Verifies corrupt bookmark ids reset atomically and orphan names cannot resurrect them. */
    @Test
    fun `read resets corrupt bookmark ids without salvaging names`() {
        val state = LegacyReadingStateMigration.read(
            preferences = preferencesXml(bookmarkedPerakim = "[2,null]"),
            bookmarkNamesFileJson = null,
        )

        assertEquals(emptySet<Int>(), state.bookmarkedPerakim)
        assertEquals(emptyMap<Int, String>(), state.bookmarkedPerekNames)
    }

    /** Verifies corrupt file metadata loses only names and never falls back to legacy preference JSON. */
    @Test
    fun `read does not resurrect legacy names when the current file exists but is corrupt`() {
        val state = LegacyReadingStateMigration.read(
            preferences = preferencesXml(),
            bookmarkNamesFileJson = "{{{corrupt",
        )

        assertEquals(setOf(2, 42), state.bookmarkedPerakim)
        assertEquals(emptyMap<Int, String>(), state.bookmarkedPerekNames)
        assertFalse(state.bookmarkNamesRequireFileMigration)
    }

    /** Pins the scalar key spellings used by the MAUI service and sync registry. */
    @Test
    fun `scalar keys remain the durable MAUI names`() {
        assertEquals("perekToLoad", LegacyReadingStateMigration.PEREK_TO_LOAD_KEY)
        assertEquals("lastLearntPerek", LegacyReadingStateMigration.LAST_LEARNT_PEREK_KEY)
    }

    private fun preferencesXml(
        bookmarkedPerakim: String = "[2,42]",
        bookmarkNamesPreference: String = """{"2":"  מדורת  ","99":"יתום"}""",
    ): LegacyAndroidSharedPreferences = LegacyAndroidSharedPreferences.parse(
        """
        <map>
            <int name="perekToLoad" value="1" />
            <int name="lastLearntPerek" value="42" />
            <string name="bookmarkedPerakim">$bookmarkedPerakim</string>
            <string name="bookmarkedPerekNames">$bookmarkNamesPreference</string>
        </map>
        """.trimIndent(),
    )
}
