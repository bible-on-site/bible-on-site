package com.tanah.daily929.dev.search.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Loading, error, availability and commentary-download status copy of the search surface. */
@Composable
internal fun StatusSection(state: SearchScreenState) {
    Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (state.isLoading) {
                CircularProgressIndicator(modifier = Modifier.size(22.dp), strokeWidth = 2.dp)
                Spacer(Modifier.width(8.dp))
            }
            Text(
                text = statusText(state),
                fontSize = 13.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.testTag(SearchAutomation.STATUS),
            )
        }
        if (state.errorMessage.isNotEmpty()) {
            Text(state.errorMessage, fontSize = 13.sp, color = MaterialTheme.colorScheme.error)
        }
        if (state.availabilityMessage.isNotEmpty()) {
            Text(state.availabilityMessage, fontSize = 13.sp)
        }
        if (state.showPerushimDownloadLink) {
            Text(
                SearchCopy.DOWNLOAD_PERUSHIM_LINK,
                fontSize = 13.sp,
                color = MaterialTheme.colorScheme.primary,
                style = MaterialTheme.typography.bodySmall.copy(textDecoration = TextDecoration.Underline),
                modifier = Modifier
                    .clickable { state.onOpenPerushimDownload() }
                    .testTag(SearchAutomation.DOWNLOAD_LINK)
                    .padding(vertical = 4.dp),
            )
        }
    }
}

private fun statusText(state: SearchScreenState): String = when {
    state.isLoading -> SearchCopy.SEARCHING
    state.query.isBlank() -> SearchCopy.RECENT_SEARCHES
    state.results.isEmpty() -> SearchCopy.NO_RESULTS
    else -> SearchCopy.resultsCount(state.results.size)
}
