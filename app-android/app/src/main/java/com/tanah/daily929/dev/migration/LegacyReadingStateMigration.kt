package com.tanah.daily929.dev.migration

import com.tanah.daily929.dev.contract.LegacyPreferenceParser

/**
 * The first migration-critical reading state adopted from the MAUI Android
 * store. Numeric values stay raw because a read-only migration adapter must
 * not rewrite or reinterpret user state before the native preference layer
 * exists.
 */
data class LegacyReadingState(
    /** Raw `perekToLoad` integer: 0 means today's perek and 1 means last learnt. */
    val perekToLoad: Int,
    /** Last learnt perek id, or `null` when MAUI stored the negative absent marker. */
    val lastLearntPerek: Int?,
    /** User-authored bookmark ids decoded with the legacy JSON boundary rules. */
    val bookmarkedPerakim: Set<Int>,
    /** Canonical custom bookmark names after blank and orphan entries are dropped. */
    val bookmarkedPerekNames: Map<Int, String>,
    /** Whether a legacy preference-only names document must move into the app-data file. */
    val bookmarkNamesRequireFileMigration: Boolean,
)

/** Deterministic reader for the first MAUI Android durable-state migration slice. */
object LegacyReadingStateMigration {
    const val PEREK_TO_LOAD_KEY = "perekToLoad"
    const val LAST_LEARNT_PEREK_KEY = "lastLearntPerek"

    private const val PEREK_TO_LOAD_DEFAULT = 0
    private const val ABSENT_PEREK_SENTINEL = -1
    private const val EMPTY_NAMES_MARKER = "{}"

    /**
     * Reads the reading-position and bookmark contract without writing to the
     * legacy store. [bookmarkNamesFileJson] is `null` only when
     * `bookmarked-perek-names.json` does not exist; an existing unreadable or
     * corrupt file is represented by its caller as empty/corrupt content and
     * therefore never falls back to the legacy preference value, matching MAUI.
     */
    fun read(
        preferences: LegacyAndroidSharedPreferences,
        bookmarkNamesFileJson: String?,
    ): LegacyReadingState {
        val bookmarks = LegacyPreferenceParser.parseBookmarkedPerakim(
            preferences.getString(LegacyPreferenceParser.BOOKMARKED_PERAKIM_KEY),
        )
        val namesSelection = selectBookmarkNames(
            preferences.getString(LegacyPreferenceParser.BOOKMARKED_PEREK_NAMES_KEY),
            bookmarkNamesFileJson,
        )
        val lastLearnt = preferences.getInt(LAST_LEARNT_PEREK_KEY, ABSENT_PEREK_SENTINEL)
        return LegacyReadingState(
            perekToLoad = preferences.getInt(PEREK_TO_LOAD_KEY, PEREK_TO_LOAD_DEFAULT),
            lastLearntPerek = if (lastLearnt >= 0) lastLearnt else null,
            bookmarkedPerakim = bookmarks,
            bookmarkedPerekNames = LegacyPreferenceParser.parseBookmarkedPerekNames(
                namesSelection.json,
                bookmarks,
            ),
            bookmarkNamesRequireFileMigration = namesSelection.requiresMigration,
        )
    }

    private fun selectBookmarkNames(
        legacyPreferenceJson: String?,
        bookmarkNamesFileJson: String?,
    ): BookmarkNamesSelection {
        if (bookmarkNamesFileJson != null) {
            return BookmarkNamesSelection(bookmarkNamesFileJson, requiresMigration = false)
        }
        val requiresMigration = !legacyPreferenceJson.isNullOrEmpty() && legacyPreferenceJson != EMPTY_NAMES_MARKER
        return BookmarkNamesSelection(
            json = if (requiresMigration) legacyPreferenceJson.orEmpty() else "",
            requiresMigration = requiresMigration,
        )
    }

    private data class BookmarkNamesSelection(
        val json: String,
        val requiresMigration: Boolean,
    )
}
