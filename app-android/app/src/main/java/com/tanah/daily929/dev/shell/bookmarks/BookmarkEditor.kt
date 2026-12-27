package com.tanah.daily929.dev.shell.bookmarks

import androidx.compose.foundation.layout.Column
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import com.tanah.daily929.dev.shell.HingeClearAlertContent
import com.tanah.daily929.dev.shell.HingeClearAlertDialog
import com.tanah.daily929.dev.shell.automationResourceId

private const val DELETE = "מחיקה"

@Composable
internal fun BookmarkEditor(manager: BookmarksManager) {
    when (val dialog = manager.dialog) {
        is BookmarkDialog.Rename -> RenameDialog(dialog, manager)
        is BookmarkDialog.Delete -> DeleteDialog(dialog, manager)
        null -> Unit
    }
}

@Composable
private fun RenameDialog(dialog: BookmarkDialog.Rename, manager: BookmarksManager) {
    HingeClearAlertDialog(
        modifier = Modifier.semantics { testTagsAsResourceId = true },
        onDismissRequest = manager::dismiss,
        content = HingeClearAlertContent(
            title = { Text("שינוי שם") },
            text = {
                OutlinedTextField(
                    value = dialog.input,
                    onValueChange = manager::editName,
                    modifier = Modifier.automationResourceId("BookmarkNameEditor"),
                    label = { Text("שם מותאם לסימניה") },
                    singleLine = true,
                    isError = dialog.failed,
                    supportingText = if (dialog.failed) {
                        { Text("לא ניתן לשמור את שם הסימניה. נסו שוב") }
                    } else {
                        null
                    },
                )
            },
            confirmButton = {
                TextButton(
                    onClick = manager::confirmRename,
                    modifier = Modifier.automationResourceId("BookmarkNameSave"),
                ) {
                    Text("שמירה")
                }
            },
            dismissButton = { BookmarkCancel(manager::dismiss, "BookmarkNameCancel") },
        ),
    )
}

@Composable
private fun DeleteDialog(dialog: BookmarkDialog.Delete, manager: BookmarksManager) {
    HingeClearAlertDialog(
        modifier = Modifier.semantics { testTagsAsResourceId = true },
        onDismissRequest = manager::dismiss,
        content = HingeClearAlertContent(
            title = { Text("מחיקת סימניה") },
            text = {
                Column {
                    Text("הסימניה \"${dialog.row.label}\" תימחק.")
                    if (dialog.failed) {
                        Text("לא ניתן למחוק את הסימניה. נסו שוב", color = MaterialTheme.colorScheme.error)
                    }
                }
            },
            confirmButton = {
                TextButton(
                    onClick = manager::confirmDelete,
                    modifier = Modifier.automationResourceId("BookmarkDeleteConfirm"),
                ) {
                    Text(DELETE, color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = { BookmarkCancel(manager::dismiss, "BookmarkDeleteCancel") },
        ),
    )
}

@Composable
private fun BookmarkCancel(onDismiss: () -> Unit, automationId: String) {
    TextButton(onClick = onDismiss, modifier = Modifier.automationResourceId(automationId)) {
        Text("ביטול")
    }
}
