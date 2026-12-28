package com.tanah.daily929.dev.preferences

import com.tanah.daily929.dev.content.AtomicFileRename
import com.tanah.daily929.dev.contract.LegacyPreferenceParser
import com.tanah.daily929.dev.contract.LegacyPreferenceParser.BOOKMARKED_PEREK_NAMES_KEY
import com.tanah.daily929.dev.diagnostics.DiagnosticEvent
import com.tanah.daily929.dev.diagnostics.DiagnosticSeverity
import com.tanah.daily929.dev.preferences.AppPreferences.Companion.KEY_BOOKMARKED_PERAKIM
import com.tanah.daily929.dev.preferences.AppPreferences.Companion.MAX_PEREK_ID
import com.tanah.daily929.dev.preferences.AppPreferences.Companion.MIN_PEREK_ID
import com.tanah.daily929.dev.sync.SyncStampingPreferenceStore
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import java.io.File
import java.io.IOException

internal class BookmarkNameStore(
    private val preferences: PreferenceKeyValueStore,
    private val file: File?,
    private val atomicRename: AtomicFileRename,
    private val report: (DiagnosticEvent) -> Unit = {},
) {
    private var reportedCorruptIds: String? = null
    private var reportedCorruptNames: String? = null

    fun readIds(): Set<Int> {
        val stored = preferences.getString(KEY_BOOKMARKED_PERAKIM, "")
        val ids = LegacyPreferenceParser.decodeBookmarkedPerakim(stored)
        if (ids == null && stored != reportedCorruptIds) {
            reportedCorruptIds = stored
            reportCorruptReset("read-bookmarks")
        }
        return ids.orEmpty().filterTo(mutableSetOf()) { it in MIN_PEREK_ID..MAX_PEREK_ID }
    }

    fun writeIds(ids: Set<Int>) {
        val previous = readIds()
        val stored = preferences.getString(KEY_BOOKMARKED_PERAKIM, "")
        if (LegacyPreferenceParser.decodeBookmarkedPerakim(stored) == null) {
            clearLocalNames()
        } else if (!ids.containsAll(previous)) {
            val names = read(previous)
            val remaining = names.filterKeys { it in ids }
            if (remaining != names) write(remaining)
        }
        preferences.putString(KEY_BOOKMARKED_PERAKIM, ids.sorted().joinToString(",", "[", "]"))
    }

    /** Recovery is not a user edit: clearing must not outrank the names held in the cloud. */
    private fun clearLocalNames() {
        if (preferences is SyncStampingPreferenceStore) {
            preferences.setWithoutSyncStamp { BookmarkNameStore(this, file, atomicRename).write(emptyMap()) }
        } else {
            write(emptyMap())
        }
    }

    fun migrateLegacy() {
        if (file == null || file.exists()) return
        val legacy = preferences.getString(BOOKMARKED_PEREK_NAMES_KEY, "")
        if (legacy.isEmpty() || legacy == EMPTY_NAMES) return
        try {
            write(LegacyPreferenceParser.parseBookmarkedPerekNames(legacy, readIds()))
        } catch (_: IOException) {
            // The legacy aggregate remains in place so the next launch can retry.
        }
    }

    fun read(ids: Set<Int>): Map<Int, String> {
        val json = if (file != null && file.exists()) {
            file.readText()
        } else {
            preferences.getString(BOOKMARKED_PEREK_NAMES_KEY, "")
        }
        val names = LegacyPreferenceParser.decodeBookmarkedPerekNames(json, ids)
        if (names == null && json != reportedCorruptNames) {
            reportedCorruptNames = json
            reportCorruptReset("read-bookmark-names")
        }
        return names.orEmpty()
    }

    private fun reportCorruptReset(action: String) =
        report(DiagnosticEvent(DiagnosticSeverity.WARNING, "preferences", action, "corrupt-json-reset"))

    fun write(names: Map<Int, String>) {
        val json = JsonObject(names.toSortedMap().mapKeys { it.key.toString() }.mapValues {
            JsonPrimitive(it.value)
        }).toString()
        if (file == null) {
            preferences.putString(BOOKMARKED_PEREK_NAMES_KEY, json)
            return
        }
        val temporary = File.createTempFile(file.name, ".tmp", file.parentFile)
        try {
            temporary.writeText(json)
            atomicRename.rename(temporary, file)
        } finally {
            temporary.delete()
        }
        preferences.putString(BOOKMARKED_PEREK_NAMES_KEY, EMPTY_NAMES)
    }

    companion object {
        const val FILE_NAME = "bookmarked-perek-names.json"
        private const val EMPTY_NAMES = "{}"
    }
}
