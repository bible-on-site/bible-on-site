package com.tanah.daily929.dev.shell.bookmarks

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.shell.FluentGlyph
import com.tanah.daily929.dev.shell.FluentIcons
import com.tanah.daily929.dev.shell.ShellAdaptive
import com.tanah.daily929.dev.shell.ShellWindowMetrics
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.theme.ActionStrokeDark
import com.tanah.daily929.dev.shell.theme.ActionStrokeLight
import com.tanah.daily929.dev.shell.theme.ActionSurfaceDark
import com.tanah.daily929.dev.shell.theme.DestructiveInkDark
import com.tanah.daily929.dev.shell.theme.DestructiveInkLight
import com.tanah.daily929.dev.shell.theme.MauiAccentOnDark
import com.tanah.daily929.dev.shell.theme.MauiGray075
import com.tanah.daily929.dev.shell.theme.MauiGray100
import com.tanah.daily929.dev.shell.theme.MauiGray275
import com.tanah.daily929.dev.shell.theme.MauiGray400
import com.tanah.daily929.dev.shell.theme.MauiGray450
import com.tanah.daily929.dev.shell.theme.MauiGray500
import com.tanah.daily929.dev.shell.theme.MauiGray575
import com.tanah.daily929.dev.shell.theme.MauiGray900
import com.tanah.daily929.dev.shell.theme.MauiPrimary

private const val MANAGER_PADDING_DP = 20
private const val CAPSULE_CLEARANCE_DP = 80
private const val ROW_ACTION_DP = 48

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
            verticalArrangement = Arrangement.spacedBy(6.dp),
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
    Text(
        text = "הקישו על סימניה כדי לפתוח את הפרק. אפשר לתת שם משלכם או להשאיר את מקור הפרק.",
        fontSize = 13.sp,
        color = if (isSystemInDarkTheme()) MauiGray275 else MauiGray500,
        modifier = Modifier.padding(start = 2.dp, end = 2.dp, bottom = 10.dp),
    )
}

@Composable
private fun BookmarksEmpty() {
    val dark = isSystemInDarkTheme()
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 48.dp),
    ) {
        FluentGlyph(
            glyph = FluentIcons.BOOKMARK_MULTIPLE_LARGE,
            color = if (dark) MauiGray450 else MauiGray400,
            size = 36.sp,
            modifier = Modifier.clearAndSetSemantics {},
        )
        Text(
            text = "אין סימניות עדיין",
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
            color = if (dark) MauiGray100 else MauiGray900,
            textAlign = TextAlign.Center,
            modifier = Modifier.automationResourceId("BookmarksEmptyLabel"),
        )
        Text(
            text = "שמרו סימניה בסרגל הקריאה כדי לחזור לפרק בקלות",
            fontSize = 14.sp,
            color = if (dark) MauiGray275 else MauiGray500,
            textAlign = TextAlign.Center,
        )
    }
}

@Composable
private fun BookmarkItem(row: BookmarkRow, manager: BookmarksManager, onOpen: () -> Unit) {
    val dark = isSystemInDarkTheme()
    val openDescription = if (row.name.isEmpty()) {
        "פתיחת הסימניה ${row.source}"
    } else {
        "פתיחת הסימניה ${row.name}, ${row.source}"
    }
    Surface(
        shape = RoundedCornerShape(10.dp),
        color = if (dark) MauiGray900 else Color.White,
        border = BorderStroke(1.dp, if (dark) MauiGray575 else MauiGray075),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
        ) {
            Column(
                modifier = Modifier
                    .weight(1f)
                    .automationResourceId("BookmarkOpen_${row.perekId}", openDescription)
                    .clickable(role = Role.Button, onClick = onOpen),
            ) {
                Text(
                    text = row.title,
                    fontSize = 17.sp,
                    fontWeight = FontWeight.Bold,
                    color = if (dark) MauiGray100 else MauiGray900,
                )
                if (row.name.isNotEmpty()) {
                    Text(
                        text = row.source,
                        fontSize = 13.sp,
                        color = if (dark) MauiGray275 else MauiGray500,
                    )
                }
            }
            BookmarkActionButton(
                glyph = FluentIcons.EDIT,
                automationId = "BookmarkRename_${row.perekId}",
                description = "שינוי השם של הסימניה ${row.source}",
                destructive = false,
            ) { manager.beginRename(row) }
            BookmarkActionButton(
                glyph = FluentIcons.DELETE,
                automationId = "BookmarkDelete_${row.perekId}",
                description = "מחיקת הסימניה ${row.source}",
                destructive = true,
            ) { manager.beginDelete(row) }
        }
    }
}

@Composable
private fun BookmarkActionButton(
    glyph: String,
    automationId: String,
    description: String,
    destructive: Boolean,
    onClick: () -> Unit,
) {
    val dark = isSystemInDarkTheme()
    val ink = when {
        destructive && dark -> DestructiveInkDark
        destructive -> DestructiveInkLight
        dark -> MauiAccentOnDark
        else -> MauiPrimary
    }
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = if (dark) ActionSurfaceDark else Color.White,
        border = BorderStroke(
            1.dp,
            when {
                destructive && dark -> DestructiveInkDark
                destructive -> DestructiveInkLight
                dark -> ActionStrokeDark
                else -> ActionStrokeLight
            },
        ),
        modifier = Modifier.size(ROW_ACTION_DP.dp),
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
            modifier = Modifier
                .fillMaxSize()
                .automationResourceId(automationId, description)
                .clickable(role = Role.Button, onClick = onClick),
        ) {
            FluentGlyph(glyph, ink, 19.sp, Modifier.clearAndSetSemantics {})
        }
    }
}
