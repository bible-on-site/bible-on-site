package com.tanah.daily929.dev.shell

import com.tanah.daily929.dev.content.JavaAtomicFileRename
import com.tanah.daily929.dev.contract.LegacyPreferenceParser.BOOKMARKED_PEREK_NAMES_KEY
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.BookmarkNameStore
import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore
import com.tanah.daily929.dev.shell.bookmarks.BookmarkDialog
import com.tanah.daily929.dev.shell.bookmarks.BookmarkRow
import com.tanah.daily929.dev.shell.bookmarks.BookmarksManager
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException

private const val LEGACY_NAMES = """{"2":"ישן"}"""

/** Local manager and MAUI bookmark storage compatibility. */
class BookmarksManagerTest {
    @get:Rule
    val folder = TemporaryFolder()

    private val store = BookmarkPreferences()
    private val file get() = File(folder.root, BookmarkNameStore.FILE_NAME)
    private val preferences by lazy { AppPreferences(store, file, JavaAtomicFileRename) }
    private val manager by lazy { BookmarksManager(preferences) }

    /** Displays an empty list without opening a dialog. */
    @Test
    fun `starts empty without saved perakim`() {
        assertTrue(manager.rows { null }.isEmpty())
        assertNull(manager.dialog)
    }

    /** Resolves labels locally and keeps the IDs in perek order, not name order. */
    @Test
    fun `sorts by perek and shows source beside the custom name`() {
        preferences.bookmarkedPerakim = setOf(12, 2, 1)
        file.writeText("""{"2":"  לימוד  ","12":" ","99":"יתום"}""")
        val rows = manager.rows { if (it == 2) "בראשית ב" else null }

        assertEquals(listOf(1, 2, 12), rows.map { it.perekId })
        assertEquals(BookmarkRow(2, "בראשית ב", "לימוד"), rows[1])
        assertEquals("לימוד (בראשית ב)", rows[1].label)
        assertEquals("פרק 1", rows[0].title)
        assertEquals("", rows[2].name)
    }

    /** Reads the legacy preference only if there is no canonical file. */
    @Test
    fun `prefers the file and does not revive legacy names on corrupt JSON`() {
        preferences.bookmarkedPerakim = setOf(2)
        store.putString(BOOKMARKED_PEREK_NAMES_KEY, LEGACY_NAMES)
        assertEquals("ישן", manager.rows { null }.single().name)
        file.writeText("""{"2":"חדש"}""")
        assertEquals("חדש", manager.rows { null }.single().name)
        file.writeText("{")
        assertEquals("", manager.rows { null }.single().name)
        assertEquals(setOf(2), preferences.bookmarkedPerakim)
    }

    /** A launch with legacy-only names moves them to app data without dropping bookmark IDs. */
    @Test
    fun `migrates a legacy aggregate to the canonical file on startup`() {
        store.putString(AppPreferences.KEY_BOOKMARKED_PERAKIM, "[2,3]")
        store.putString(BOOKMARKED_PEREK_NAMES_KEY, """{"2":" ישן ","9":"יתום"}""")
        assertEquals(setOf(2, 3), preferences.bookmarkedPerakim)
        assertEquals(LEGACY_NAMES, file.readText())
        assertEquals("{}", store.getString(BOOKMARKED_PEREK_NAMES_KEY, ""))
    }

    /** Writes valid canonical JSON and can clear a name without removing the bookmark. */
    @Test
    fun `renames with trimmed text and clears custom name on blank save`() {
        preferences.bookmarkedPerakim = setOf(2)
        store.putString(BOOKMARKED_PEREK_NAMES_KEY, LEGACY_NAMES)
        manager.beginRename(manager.rows { null }.single())
        assertEquals("ישן", (manager.dialog as BookmarkDialog.Rename).input)
        manager.editName("  שם \"חדש\"  ")
        manager.confirmRename()
        assertNull(manager.dialog)
        assertEquals("""{"2":"שם \"חדש\""}""", file.readText())
        assertEquals("{}", store.getString(BOOKMARKED_PEREK_NAMES_KEY, ""))
        val reopened = AppPreferences(store, file, JavaAtomicFileRename)
        assertEquals(mapOf(2 to "שם \"חדש\""), reopened.bookmarkedPerekNames(setOf(2)))

        manager.beginRename(manager.rows { null }.single())
        manager.editName("   ")
        manager.confirmRename()
        assertEquals("{}", file.readText())
        assertEquals(setOf(2), preferences.bookmarkedPerakim)
    }

    /** Failed writes leave the persisted/displayed name unchanged and the dialog editable. */
    @Test
    fun `does not expose a failed rename`() {
        val unwritablePath = File(File(folder.root, "missing-parent"), BookmarkNameStore.FILE_NAME)
        store.putString(BOOKMARKED_PEREK_NAMES_KEY, LEGACY_NAMES)
        val blockedPreferences = AppPreferences(store, unwritablePath, JavaAtomicFileRename)
        blockedPreferences.bookmarkedPerakim = setOf(2)
        val blocked = BookmarksManager(blockedPreferences)

        blocked.beginRename(blocked.rows { null }.single())
        blocked.editName("חדש")
        blocked.confirmRename()
        assertTrue((blocked.dialog as BookmarkDialog.Rename).failed)
        assertEquals("ישן", blocked.rows { null }.single().name)
        assertFalse(unwritablePath.exists())
        blocked.editName("שוב")
        assertFalse((blocked.dialog as BookmarkDialog.Rename).failed)
        blocked.dismiss()
        assertNull(blocked.dialog)
        assertEquals("ישן", blocked.rows { null }.single().name)

        blocked.beginDelete(blocked.rows { null }.single())
        blocked.confirmDelete()
        assertTrue((blocked.dialog as BookmarkDialog.Delete).failed)
        assertEquals(setOf(2), blockedPreferences.bookmarkedPerakim)
    }

    /** Replacement failure preserves the old file and removes the uncommitted temporary file. */
    @Test
    fun `failed replacement preserves the saved name and bookmark`() {
        file.writeText(LEGACY_NAMES)
        val blocked = AppPreferences(store, file) { _, _ -> throw IOException("Replacement failed") }
        blocked.bookmarkedPerakim = setOf(2)

        assertFalse(blocked.renameBookmark(2, "חדש"))
        assertFalse(blocked.removeBookmark(2))
        assertEquals(setOf(2), blocked.bookmarkedPerakim)
        assertEquals(LEGACY_NAMES, file.readText())
        assertEquals(listOf(file), folder.root.listFiles()?.toList())
    }

    /** Cancel and confirm are distinct; deleted metadata cannot revive on re-add. */
    @Test
    fun `deletes bookmark and name only after confirmation`() {
        preferences.bookmarkedPerakim = setOf(2, 3)
        file.writeText("""{"2":"ראשון","3":"שני"}""")
        val row = manager.rows { null }.first()
        manager.beginDelete(row)
        assertEquals(BookmarkDialog.Delete(row), manager.dialog)
        manager.dismiss()
        assertEquals(setOf(2, 3), preferences.bookmarkedPerakim)

        manager.beginDelete(row)
        manager.confirmDelete()
        assertNull(manager.dialog)
        assertEquals(setOf(3), preferences.bookmarkedPerakim)
        assertEquals("""{"3":"שני"}""", file.readText())
        assertTrue(preferences.toggleBookmark(2))
        assertEquals("", manager.rows { null }.first().name)
    }

    /** Removing through the existing reader menu also clears the legacy name. */
    @Test
    fun `reader toggle removes custom name before re-adding`() {
        preferences.bookmarkedPerakim = setOf(2)
        store.putString(BOOKMARKED_PEREK_NAMES_KEY, LEGACY_NAMES)
        assertFalse(preferences.toggleBookmark(2))
        assertTrue(preferences.toggleBookmark(2))
        assertEquals("", manager.rows { null }.single().name)
        assertEquals("{}", file.readText())
    }
}

private class BookmarkPreferences : PreferenceKeyValueStore {
    private val strings = mutableMapOf<String, String>()

    override fun getInt(key: String, defaultValue: Int): Int = defaultValue
    override fun getBoolean(key: String, defaultValue: Boolean): Boolean = defaultValue
    override fun putInt(key: String, value: Int) = Unit
    override fun putBoolean(key: String, value: Boolean) = Unit
    override fun getString(key: String, defaultValue: String): String = strings[key] ?: defaultValue
    override fun putString(key: String, value: String) {
        strings[key] = value
    }
    override fun getDouble(key: String, defaultValue: Double): Double = defaultValue
    override fun putDouble(key: String, value: Double) = Unit
    override fun remove(key: String) {
        strings.remove(key)
    }
}
