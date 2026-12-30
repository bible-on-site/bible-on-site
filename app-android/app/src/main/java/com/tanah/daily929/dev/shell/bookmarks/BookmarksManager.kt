package com.tanah.daily929.dev.shell.bookmarks

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.preferences.AppPreferences

internal data class BookmarkRow(val perekId: Int, val source: String, val name: String) {
    val title: String get() = name.ifEmpty { source }
    val label: String get() = if (name.isEmpty()) source else "$name ($source)"
}

internal sealed interface BookmarkDialog {
    data class Rename(val row: BookmarkRow, val input: String, val failed: Boolean = false) : BookmarkDialog
    data class Delete(val row: BookmarkRow, val failed: Boolean = false) : BookmarkDialog
}

internal class BookmarksManager(private val preferences: AppPreferences) {
    var dialog by mutableStateOf<BookmarkDialog?>(null)
        private set

    fun rows(source: (Int) -> String?): List<BookmarkRow> {
        val ids = preferences.bookmarkedPerakim
        val names = preferences.bookmarkedPerekNames(ids)
        return ids.sorted().map { BookmarkRow(it, source(it).orEmpty().ifEmpty { "פרק $it" }, names[it].orEmpty()) }
    }

    fun beginRename(row: BookmarkRow) {
        dialog = BookmarkDialog.Rename(row, row.name)
    }

    fun editName(input: String) {
        val rename = dialog as? BookmarkDialog.Rename ?: return
        dialog = rename.copy(input = input, failed = false)
    }

    fun confirmRename() {
        val rename = dialog as? BookmarkDialog.Rename ?: return
        dialog = if (preferences.renameBookmark(rename.row.perekId, rename.input)) null else rename.copy(failed = true)
    }

    fun beginDelete(row: BookmarkRow) {
        dialog = BookmarkDialog.Delete(row)
    }

    fun confirmDelete() {
        val delete = dialog as? BookmarkDialog.Delete ?: return
        dialog = if (preferences.removeBookmark(delete.row.perekId)) null else delete.copy(failed = true)
    }

    fun dismiss() {
        dialog = null
    }
}
