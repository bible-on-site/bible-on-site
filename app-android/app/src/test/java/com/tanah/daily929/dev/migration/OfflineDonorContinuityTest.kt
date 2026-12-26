package com.tanah.daily929.dev.migration

import com.tanah.daily929.dev.content.AtomicFileRename
import com.tanah.daily929.dev.content.JavaAtomicFileRename
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.BookmarkNameStore
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException

/** Host coverage for adopting a donor's locally persisted state without cloud access. */
class OfflineDonorContinuityTest {
    @get:Rule
    val directory = TemporaryFolder()

    /** An anonymous identity and the latest local edits remain usable across repeated opens. */
    @Test
    fun `reopening an offline edited donor keeps identity and adopts the latest reading state`() {
        val preferences = donorPreferences()
        val namesFile = directory.root.resolve(BookmarkNameStore.FILE_NAME)
        val donorAuth = """
            <map><string name="com.google.firebase.auth.FIREBASE_USER">{
              "type":"com.google.firebase.auth.internal.DefaultFirebaseUser",
              "cachedTokenState":"fixture-only","applicationName":"[DEFAULT]","anonymous":true,"version":"2",
              "userInfos":["{\"providerId\":\"firebase\",\"userId\":\"offline-donor-uid\"}"]
            }</string></map>
        """.trimIndent()
        val donorInstallation = """
            {"Fid":"offline-donor-fid","Status":3,"TokenCreationEpochInSecs":1766000000,"ExpiresInSecs":604800}
        """.trimIndent()

        assertEquals(
            LegacyFirebaseAuthStoreState.PlaintextUser("offline-donor-uid", "[DEFAULT]", true),
            LegacyFirebaseAuthStore.readStoreXml(donorAuth),
        )
        assertEquals(
            LegacyPersistedInstallationState.PersistedInstallation("offline-donor-fid", true, 1766000000L, 604800L),
            LegacyPersistedInstallation.read(donorInstallation),
        )

        val first = AppPreferences(preferences, namesFile, JavaAtomicFileRename)
        assertDonorReadingState(first)
        assertEquals("{}", preferences.getString(BOOKMARK_NAMES_KEY, ""))
        val migratedBytes = namesFile.readText()
        val reopened = AppPreferences(preferences, namesFile, JavaAtomicFileRename)
        assertDonorReadingState(reopened)
        assertEquals(migratedBytes, namesFile.readText())
        assertEquals(OFFLINE_EDIT_STAMPS, preferences.getString("cloudSyncStamps.v1", ""))
    }

    /** The legacy aggregate is not cleared until its replacement is durable. */
    @Test
    fun `a failed offline bookmark migration leaves the donor aggregate available for retry`() {
        val preferences = donorPreferences()
        val namesFile = directory.root.resolve(BookmarkNameStore.FILE_NAME)
        val originalNames = preferences.getString(BOOKMARK_NAMES_KEY, "")
        val failingRename = object : AtomicFileRename {
            override fun rename(source: File, destination: File) {
                throw IOException("fixture disk failure")
            }
        }

        assertDonorReadingState(AppPreferences(preferences, namesFile, failingRename))
        assertFalse(namesFile.exists())
        assertEquals(originalNames, preferences.getString(BOOKMARK_NAMES_KEY, ""))
        assertDonorReadingState(AppPreferences(preferences, namesFile, JavaAtomicFileRename))
        assertEquals("{}", preferences.getString(BOOKMARK_NAMES_KEY, ""))
    }

    /** A donor with no persisted state is not treated as a signed-in user. */
    @Test
    fun `an empty offline donor does not fabricate identity bookmarks or progress`() {
        val namesFile = directory.root.resolve(BookmarkNameStore.FILE_NAME)
        val state = AppPreferences(InMemoryPreferenceStore(), namesFile, JavaAtomicFileRename)

        assertEquals(LegacyFirebaseAuthStoreState.Absent, LegacyFirebaseAuthStore.readStoreXml(null))
        assertEquals(LegacyPersistedInstallationState.Absent, LegacyPersistedInstallation.read(null))
        assertNull(state.lastLearntPerek)
        assertEquals(emptySet<Int>(), state.bookmarkedPerakim)
        assertFalse(namesFile.exists())
    }

    private fun assertDonorReadingState(state: AppPreferences) {
        assertEquals(1, state.perekToLoad)
        assertEquals(154, state.lastLearntPerek)
        assertEquals(1.25, state.fontFactor, 0.0)
        assertEquals(1.5, state.recitationSpeed, 0.0)
        assertFalse(state.divineNameMaskingEnabled)
        assertEquals(setOf(2, 154), state.bookmarkedPerakim)
        assertEquals(mapOf(2 to "קיים", 154 to "סימניה ללא רשת"), state.bookmarkedPerekNames(state.bookmarkedPerakim))
    }

    private fun donorPreferences() = InMemoryPreferenceStore().apply {
        putInt("perekToLoad", 1)
        putInt("lastLearntPerek", 154)
        putDouble("fontFactor", 1.25)
        putDouble("recitationSpeed", 1.5)
        putBoolean("divineNameMaskingEnabled", false)
        putString("bookmarkedPerakim", "[2,154]")
        putString(BOOKMARK_NAMES_KEY, """{"2":"קיים","154":"סימניה ללא רשת","42":"removed"}""")
        putString("cloudSyncStamps.v1", OFFLINE_EDIT_STAMPS)
    }

    private companion object {
        private const val BOOKMARK_NAMES_KEY = "bookmarkedPerekNames"
        private const val OFFLINE_EDIT_STAMPS =
            """{"bookmarkedPerakim":{"UpdatedAtMs":1766000000001,"Tombstone":false}}"""
    }
}
