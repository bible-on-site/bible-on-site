package com.tanah.daily929.dev.search.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** Shared title and dismiss chrome of the search filter sheets. */
@Composable
internal fun SheetHeader(title: String, onDismiss: () -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp),
    ) {
        Text(
            title,
            fontWeight = FontWeight.Bold,
            fontSize = 18.sp,
            modifier = Modifier
                .weight(1f)
                .testTag(SearchAutomation.SHEET_TITLE),
        )
        IconButton(
            onClick = onDismiss,
            modifier = Modifier.testTag(SearchAutomation.SHEET_DISMISS),
        ) {
            Text(
                "×",
                fontSize = 22.sp,
                modifier = Modifier.semantics { contentDescription = SearchCopy.CLOSE_SETTINGS },
            )
        }
    }
}

/** Copy and visibility of the filter chips for one composition frame. */
internal data class FilterChipSummaries(
    val kinds: String,
    val books: String,
    val options: String,
    val clearVisible: Boolean,
)

/** User actions of the filter-chip row. */
internal data class FilterChipActions(
    val kindsClick: () -> Unit,
    val booksClick: () -> Unit,
    val optionsClick: () -> Unit,
    val clearAllClick: () -> Unit,
)

/** The three filter chips plus their contextual clear-all action. */
@Composable
internal fun FilterChipsRow(
    summaries: FilterChipSummaries,
    actions: FilterChipActions,
) {
    Row(
        modifier = Modifier
            .horizontalScroll(rememberScrollState())
            .testTag(SearchAutomation.FILTER_CHIPS)
            .padding(horizontal = 16.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        FilterChip(summaries.kinds, SearchAutomation.KINDS_TAB, SearchAutomation.KINDS_SUMMARY, actions.kindsClick)
        FilterChip(summaries.books, SearchAutomation.BOOKS_TAB, SearchAutomation.BOOKS_SUMMARY, actions.booksClick)
        FilterChip(
            summaries.options,
            SearchAutomation.OPTIONS_TAB,
            SearchAutomation.OPTIONS_SUMMARY,
            actions.optionsClick,
        )
        if (summaries.clearVisible) {
            Surface(
                shape = RoundedCornerShape(10.dp),
                color = MaterialTheme.colorScheme.surface,
                tonalElevation = 1.dp,
                modifier = Modifier
                    .clickable(onClick = actions.clearAllClick)
                    .testTag(SearchAutomation.CLEAR_ALL),
            ) {
                Text(
                    SearchCopy.CLEAR_ALL,
                    fontSize = 13.sp,
                    color = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                )
            }
        }
    }
}

@Composable
private fun FilterChip(
    label: String,
    automationId: String,
    summaryAutomationId: String,
    onClick: () -> Unit,
) {
    Surface(
        shape = RoundedCornerShape(10.dp),
        color = MaterialTheme.colorScheme.surface,
        tonalElevation = 1.dp,
        modifier = Modifier
            .clickable(onClick = onClick)
            .testTag(automationId),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
        ) {
            Text(
                label,
                fontSize = 13.sp,
                modifier = Modifier.testTag(summaryAutomationId),
            )
            Text("⌄", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}
