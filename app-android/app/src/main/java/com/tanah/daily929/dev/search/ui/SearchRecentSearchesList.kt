package com.tanah.daily929.dev.search.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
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
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable {
                        state.submit(phrase)
                        keyboardController?.hide()
                    }
                    .padding(horizontal = 20.dp, vertical = 16.dp),
            ) {
                Text(
                    phrase,
                    fontSize = 16.sp,
                    modifier = Modifier.testTag(SearchAutomation.RECENT_PHRASE),
                )
            }
        }
    }
}
