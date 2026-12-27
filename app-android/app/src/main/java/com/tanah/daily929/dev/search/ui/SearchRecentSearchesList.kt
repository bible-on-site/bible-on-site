package com.tanah.daily929.dev.search.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Recent-search list of the empty search panel — locally stored phrases, most recent first. */
@Composable
internal fun RecentSearchesList(state: SearchScreenState) {
    val keyboardController = LocalSoftwareKeyboardController.current
    if (state.recentSearches.isEmpty()) {
        Text(
            SearchCopy.NO_RECENT,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 20.dp),
        )
        return
    }
    LazyColumn(modifier = Modifier.testTag(SearchAutomation.RECENT)) {
        items(state.recentSearches, key = { it }) { phrase ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(16.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable {
                        state.submit(phrase)
                        keyboardController?.hide()
                    }
                    .padding(horizontal = 20.dp, vertical = 16.dp),
            ) {
                Icon(HistoryIcon, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(
                    phrase,
                    fontSize = 16.sp,
                    modifier = Modifier.testTag(SearchAutomation.RECENT_PHRASE),
                )
            }
        }
    }
}

private val HistoryIcon = ImageVector.Builder("History", 24.dp, 24.dp, 24f, 24f)
    .addPath(
        pathData = PathParser().parsePathString(
            "M13 3a9 9 0 0 0-9 9H1l3.89 3.89.07.14L9 12H6a7 7 0 1 1 2.05 4.95L6.64 18.36A9 9 0 1 0 13 3z" +
                "M12 7v6l5.25 3.15.75-1.23-4.5-2.67V7z",
        ).toNodes(),
        fill = SolidColor(Color.Black),
    )
    .build()
