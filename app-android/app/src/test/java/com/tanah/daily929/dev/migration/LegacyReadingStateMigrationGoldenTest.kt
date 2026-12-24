package com.tanah.daily929.dev.migration

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val CURRENT_PREFERENCES_FIXTURE = "maui-shared-preferences.current.xml"
private const val LEGACY_PREFERENCES_FIXTURE = "maui-shared-preferences.legacy.xml"
private const val CURRENT_NAMES_FIXTURE = "bookmarked-perek-names.current.json"
private const val CORRUPT_NAMES_FIXTURE = "bookmarked-perek-names.corrupt.json"
private const val MALFORMED_PREFERENCES_FIXTURE = "maui-shared-preferences.malformed.xml"

/** Golden migration reads over real MAUI-produced preference and file shapes. */
class LegacyReadingStateMigrationGoldenTest {
    /** Verifies the current file-backed bookmark-names shape wins over the small preference marker. */
    @Test
    fun `current file backed golden shape reads bookmarks and names without migration`() {
        val state = readState(
            preferencesFixture = CURRENT_PREFERENCES_FIXTURE,
            namesFixture = CURRENT_NAMES_FIXTURE,
        )

        assertEquals(1, state.perekToLoad)
        assertEquals(42, state.lastLearntPerek)
        assertEquals(setOf(2, 42), state.bookmarkedPerakim)
        assertEquals(expectedBookmarkNames, state.bookmarkedPerekNames)
        assertFalse(state.bookmarkNamesRequireFileMigration)
    }

    /** Verifies the legacy preference-only aggregate remains adoptable when no file exists. */
    @Test
    fun `legacy preference names golden shape reads the same names and marks file migration`() {
        val state = readState(
            preferencesFixture = LEGACY_PREFERENCES_FIXTURE,
            namesFixture = null,
        )

        assertEquals(setOf(2, 42), state.bookmarkedPerakim)
        assertEquals(expectedBookmarkNames, state.bookmarkedPerekNames)
        assertTrue(state.bookmarkNamesRequireFileMigration)
    }

    /** Verifies an existing corrupt names file never falls back to a legacy preference aggregate. */
    @Test
    fun `corrupt names file loses only names and does not fall back`() {
        for (preferencesFixture in listOf(CURRENT_PREFERENCES_FIXTURE, LEGACY_PREFERENCES_FIXTURE)) {
            val state = readState(
                preferencesFixture = preferencesFixture,
                namesFixture = CORRUPT_NAMES_FIXTURE,
            )

            assertEquals(preferencesFixture, setOf(2, 42), state.bookmarkedPerakim)
            assertEquals(preferencesFixture, emptyMap<Int, String>(), state.bookmarkedPerekNames)
            assertFalse(preferencesFixture, state.bookmarkNamesRequireFileMigration)
        }
    }

    /** Verifies malformed XML degrades to defaults without throwing or resetting other data itself. */
    @Test
    fun `malformed preferences XML is a read miss with safe defaults`() {
        val state = readState(
            preferencesFixture = MALFORMED_PREFERENCES_FIXTURE,
            namesFixture = null,
        )

        assertEquals(0, state.perekToLoad)
        assertEquals(null, state.lastLearntPerek)
        assertEquals(emptySet<Int>(), state.bookmarkedPerakim)
        assertEquals(emptyMap<Int, String>(), state.bookmarkedPerekNames)
        assertFalse(state.bookmarkNamesRequireFileMigration)
    }

    private fun readState(preferencesFixture: String, namesFixture: String?) =
        LegacyReadingStateMigration.read(
            preferences = LegacyAndroidSharedPreferences.parse(
                MigrationFixtureResources.text(preferencesFixture),
            ),
            bookmarkNamesFileJson = namesFixture?.let(MigrationFixtureResources::text),
        )

    private val expectedBookmarkNames = mapOf(
        2 to "מדורת & \"quoted\" <tag>",
        42 to "בראשית י א",
    )
}
