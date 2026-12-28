package com.tanah.daily929.dev.preferences

import com.tanah.daily929.dev.content.JavaAtomicFileRename
import com.tanah.daily929.dev.contract.LegacyPreferenceParser
import com.tanah.daily929.dev.diagnostics.DiagnosticLogger
import com.tanah.daily929.dev.diagnostics.DiagnosticSeverity
import com.tanah.daily929.dev.sync.AUTHENTICATED_UID
import com.tanah.daily929.dev.sync.MemoryCloud
import com.tanah.daily929.dev.sync.ReconnectSyncCoordinator
import com.tanah.daily929.dev.sync.SyncStampingPreferenceStore
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.io.IOException

/** Out-of-range writes clamp and unreadable bookmarks reset with a trace. */
class PreferenceRecoveryTest {
    private val store = InMemoryPreferenceStore()
    private val events = mutableListOf<Pair<DiagnosticSeverity, String>>()
    private val preferences = AppPreferences(store).apply {
        diagnosticLogger = DiagnosticLogger { severity, _, message -> events.add(severity to message) }
    }

    @Test
    /** Finite values clamp to the range; non-numbers fall back to the default. */
    fun `programmatic out of range sizes clamp`() {
        preferences.pasukFontPercent = 1000.0
        preferences.perushFontPercent = -5.0

        assertEquals(200.0, preferences.pasukFontPercent, 0.0)
        assertEquals(50.0, preferences.perushFontPercent, 0.0)
        preferences.readingLetterSpacing = 9.0
        assertEquals(2.0, preferences.readingLetterSpacing, 0.0)
        preferences.articleFontPercent = Double.NaN
        assertEquals(100.0, preferences.articleFontPercent, 0.0)
    }

    @Test
    /** Each corrupt value is traced once, however often it is read. */
    fun `corrupt bookmarks reset to empty with one trace per corrupt value`() {
        for (corrupt in listOf("[24,", "{\"24\":1}", "[24,\"x\"]")) {
            store.putString(AppPreferences.KEY_BOOKMARKED_PERAKIM, corrupt)

            assertTrue(preferences.bookmarkedPerakim.isEmpty())
            assertTrue(preferences.bookmarkedPerakim.isEmpty())
        }

        assertEquals(3, events.size)
        assertTrue(events.all { (severity, message) ->
            severity == DiagnosticSeverity.WARNING && "read-bookmarks" in message
        })
    }

    @Test
    /** The reset state accepts new bookmarks. */
    fun `a bookmark saved after a reset replaces the corrupt value`() {
        store.putString(AppPreferences.KEY_BOOKMARKED_PERAKIM, "[24,")

        assertTrue(preferences.toggleBookmark(7))

        assertEquals(setOf(7), preferences.bookmarkedPerakim)
    }

    @Test
    /** A new bookmark never inherits a name left behind by an earlier one. */
    fun `a bookmark re-added after a reset has no stale name`() {
        store.putString(AppPreferences.KEY_BOOKMARKED_PERAKIM, "[7,")
        store.putString(LegacyPreferenceParser.BOOKMARKED_PEREK_NAMES_KEY, """{"7":"old","8":"older"}""")

        for (perekId in listOf(7, 8)) {
            assertTrue(preferences.toggleBookmark(perekId))
        }

        assertTrue(preferences.bookmarkedPerekNames(setOf(7, 8)).isEmpty())
        assertTrue(preferences.renameBookmark(7, "new"))
        assertTrue(preferences.toggleBookmark(9))
        assertEquals(mapOf(7 to "new"), preferences.bookmarkedPerekNames(setOf(7, 8, 9)))
    }

    @Test
    /** If stale names cannot be cleared, the bookmark is not saved alongside them. */
    fun `a bookmark is not added when stale names cannot be cleared`() {
        val file = File.createTempFile("names", ".json").apply { deleteOnExit() }
        val blocked = AppPreferences(store, file) { _, _ -> throw IOException("Replacement failed") }
        store.putString(AppPreferences.KEY_BOOKMARKED_PERAKIM, "[7,")

        assertFalse(blocked.toggleBookmark(7))

        assertTrue(blocked.bookmarkedPerakim.isEmpty())
    }

    @Test
    /** Re-adding a synced bookmark after corruption takes its name back from the cloud. */
    fun `recovery does not wipe synced bookmark names`() = runBlocking {
        val cloud = MemoryCloud()
        val file = File.createTempFile("names", ".json").apply { delete(); deleteOnExit() }
        val syncStore =
            SyncStampingPreferenceStore(store, bookmarkNamesFile = file, atomicRename = JavaAtomicFileRename)
        val synced = AppPreferences(syncStore, file, JavaAtomicFileRename)
        val sync = ReconnectSyncCoordinator(syncStore, cloud) { AUTHENTICATED_UID }
        assertTrue(synced.toggleBookmark(7))
        assertTrue(synced.renameBookmark(7, "kept"))
        sync.syncNow()
        store.putString(AppPreferences.KEY_BOOKMARKED_PERAKIM, "[7,")

        assertTrue(synced.toggleBookmark(7))
        assertTrue(synced.bookmarkedPerekNames(setOf(7)).isEmpty())
        sync.syncNow()

        assertEquals(mapOf(7 to "kept"), synced.bookmarkedPerekNames(setOf(7)))
        val names = requireNotNull(cloud.document?.get(LegacyPreferenceParser.BOOKMARKED_PEREK_NAMES_KEY))
        assertEquals("""{"7":"kept"}""", (names.value as JsonPrimitive).content)
    }

    @Test
    /** Unreadable names are dropped with a trace while the bookmarks survive. */
    fun `corrupt bookmark names reset with a trace`() {
        store.putString(AppPreferences.KEY_BOOKMARKED_PERAKIM, "[7]")
        store.putString(LegacyPreferenceParser.BOOKMARKED_PEREK_NAMES_KEY, "{\"7\":")

        assertTrue(preferences.bookmarkedPerekNames(setOf(7)).isEmpty())
        assertEquals(setOf(7), preferences.bookmarkedPerakim)

        assertTrue("read-bookmark-names" in events.single().second)
    }

    @Test
    /** Valid values are never reported as corrupt. */
    fun `readable bookmarks keep valid perek ids without a trace`() {
        for (stored in listOf("", "null", "[]")) {
            store.putString(AppPreferences.KEY_BOOKMARKED_PERAKIM, stored)
            assertTrue(preferences.bookmarkedPerakim.isEmpty())
        }
        store.putString(AppPreferences.KEY_BOOKMARKED_PERAKIM, "[0,1,929,930]")

        assertEquals(setOf(1, 929), preferences.bookmarkedPerakim)
        assertTrue(events.isEmpty())
    }
}
