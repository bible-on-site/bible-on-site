package com.tanah.daily929.dev.search.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.search.SearchSort

/** Sort row and sheet controls of the search surface — split from the panel shell. */

@Composable
internal fun SortRow(state: SearchScreenState, onClick: () -> Unit) {
    state.filterVersion
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .clickable(onClick = onClick)
            .testTag(SearchAutomation.SORT_BUTTON)
            .padding(horizontal = 16.dp, vertical = 4.dp),
    ) {
        Text(
            if (state.sorting == SearchSort.RELEVANCE) SearchCopy.SORT_RELEVANCE else SearchCopy.SORT_GENERATION,
            fontSize = 13.sp,
        )
        Text("⌄", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
internal fun SortSheet(state: SearchScreenState, onSelectionMade: () -> Unit) {
    state.filterVersion
    Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp)) {
        SortOption(
            label = SearchCopy.SORT_RELEVANCE,
            selected = state.sorting == SearchSort.RELEVANCE,
            automationId = SearchAutomation.SORT_RELEVANCE,
        ) {
            state.sorting = SearchSort.RELEVANCE
            onSelectionMade()
        }
        SortOption(
            label = SearchCopy.SORT_GENERATION,
            selected = state.sorting == SearchSort.GENERATION,
            automationId = SearchAutomation.SORT_GENERATION,
        ) {
            state.sorting = SearchSort.GENERATION
            onSelectionMade()
        }
    }
}

@Composable
private fun SortOption(
    label: String,
    selected: Boolean,
    automationId: String,
    onClick: () -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(vertical = 4.dp),
    ) {
        RadioButton(
            selected = selected,
            onClick = null,
            modifier = Modifier.testTag(automationId),
        )
        Text(label, fontSize = 14.sp)
    }
}
