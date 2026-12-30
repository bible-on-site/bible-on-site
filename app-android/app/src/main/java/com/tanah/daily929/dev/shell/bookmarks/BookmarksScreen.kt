package com.tanah.daily929.dev.shell.bookmarks

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.shell.ShellAdaptive
import com.tanah.daily929.dev.shell.ShellWindowMetrics
import com.tanah.daily929.dev.shell.automationResourceId

private const val BOOKMARKS_TITLE = "סימניות"
private const val MANAGER_PADDING_DP = 20
private const val CAPSULE_CLEARANCE_DP = 64

@Composable
internal fun BookmarksEntry(onOpen: () -> Unit) {
    Surface(
        onClick = onOpen,
        shape = MaterialTheme.shapes.medium,
        tonalElevation = 1.dp,
        modifier = Modifier.fillMaxWidth().automationResourceId("SettingsBookmarksRow"),
    ) {
        Text(BOOKMARKS_TITLE, modifier = Modifier.padding(16.dp), style = MaterialTheme.typography.titleMedium)
    }
}

@Composable
internal fun BookmarksScreen(
    manager: BookmarksManager,
    list: BookmarksList,
    capsuleVisible: Boolean,
    windowMetrics: ShellWindowMetrics,
    onOpen: (Int) -> Unit,
) {
    Column(
        modifier = Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)
            .padding(horizontal = MANAGER_PADDING_DP.dp)
            .padding(top = if (capsuleVisible) CAPSULE_CLEARANCE_DP.dp else MANAGER_PADDING_DP.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        LazyColumn(
            state = list.scroll,
            modifier = Modifier.widthIn(max = ShellAdaptive.scaffoldContentMaxWidthDp(windowMetrics).dp)
                .fillMaxWidth().automationResourceId("BookmarksList"),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item { BookmarksHeading() }
            if (list.rows.isEmpty()) item { BookmarksEmpty() }
            items(list.rows, key = { it.perekId }) { row ->
                BookmarkItem(row, manager) { onOpen(row.perekId) }
            }
        }
    }
    BookmarkEditor(manager)
}

internal class BookmarksList(val rows: List<BookmarkRow>, val scroll: LazyListState)

@Composable
private fun BookmarksHeading() {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            BOOKMARKS_TITLE,
            style = MaterialTheme.typography.headlineSmall,
            modifier = Modifier.semantics { heading() },
        )
        Text("הקישו על סימניה כדי לפתוח את הפרק. אפשר לתת שם משלכם או להשאיר את מקור הפרק.")
    }
}

@Composable
private fun BookmarksEmpty() {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text("אין סימניות עדיין", modifier = Modifier.automationResourceId("BookmarksEmptyLabel"))
        Text("שמרו סימניה בסרגל הקריאה כדי לחזור לפרק בקלות")
    }
}

@Composable
private fun BookmarkItem(row: BookmarkRow, manager: BookmarksManager, onOpen: () -> Unit) {
    Surface(shape = MaterialTheme.shapes.medium, tonalElevation = 1.dp, modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(8.dp)) {
            Column(
                modifier = Modifier.fillMaxWidth().automationResourceId("BookmarkOpen", row.label)
                    .clickable(onClick = onOpen).padding(8.dp),
            ) {
                Text(row.title, style = MaterialTheme.typography.titleMedium)
                if (row.name.isNotEmpty()) Text(row.source)
            }
            Row {
                TextButton(
                    onClick = { manager.beginRename(row) },
                    modifier = Modifier.automationResourceId("BookmarkRename", "שינוי השם של הסימניה ${row.source}"),
                ) { Text("שינוי שם") }
                TextButton(
                    onClick = { manager.beginDelete(row) },
                    modifier = Modifier.automationResourceId("BookmarkDelete", "מחיקת הסימניה ${row.source}"),
                ) { Text("מחיקה") }
            }
        }
    }
}
