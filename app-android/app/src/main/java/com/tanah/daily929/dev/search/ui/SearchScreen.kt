package com.tanah.daily929.dev.search.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider

import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.search.SearchKind
import com.tanah.daily929.dev.search.SearchKindAvailability
import com.tanah.daily929.dev.search.SearchResult
import com.tanah.daily929.dev.search.SearchSort

/**
 * The unified search surface — the Compose port of the reference
 * FloatingSearchBar's full experience: header, filter chips, sort row,
 * status line, availability copy with the perushim-download link, history
 * and results lists, and the three filter sheets. RTL is forced locally so
 * the surface reads correctly regardless of the host layout direction.
 */

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SearchScreen(
    state: SearchScreenState,
    modifier: Modifier = Modifier,
) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        Column(modifier = modifier.fillMaxSize()) {
            SearchHeader(state)
            if (state.isPanelOpen) {
                SearchPanel(state)
            }
        }
    }
}

@Composable
private fun SearchHeader(state: SearchScreenState) {
    val focusRequester = remember { FocusRequester() }
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .height(56.dp),
        color = MaterialTheme.colorScheme.surfaceVariant,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier.padding(horizontal = 8.dp),
        ) {
            IconButton(
                onClick = { if (state.isPanelOpen) state.close() else state.open() },
                modifier = Modifier.testTag(SearchAutomation.NAVIGATION_BUTTON),
            ) {
                Text(
                    "←",
                    fontSize = 22.sp,
                    modifier = Modifier.semantics { contentDescription = SearchCopy.CLOSE_SEARCH },
                )
            }
            TextField(
                value = state.query,
                onValueChange = { state.onQueryChange(it) },
                placeholder = { Text(state.placeholder) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { state.submit() }),
                colors = TextFieldDefaults.colors(
                    focusedContainerColor = Color.Transparent,
                    unfocusedContainerColor = Color.Transparent,
                    focusedIndicatorColor = Color.Transparent,
                    unfocusedIndicatorColor = Color.Transparent,
                ),
                modifier = Modifier
                    .weight(1f)
                    .focusRequester(focusRequester)
                    .testTag(SearchAutomation.INPUT),
            )
            if (state.query.isNotEmpty()) {
                IconButton(
                    onClick = { state.onQueryChange("") },
                    modifier = Modifier.testTag(SearchAutomation.CLEAR_BUTTON),
                ) {
                    Text(
                        "×",
                        fontSize = 22.sp,
                        modifier = Modifier.semantics { contentDescription = SearchCopy.CLEAR_SEARCH },
                    )
                }
            }
        }
    }
    LaunchedEffect(state.isPanelOpen) {
        if (state.isPanelOpen) {
            focusRequester.requestFocus()
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SearchPanel(state: SearchScreenState) {
    var activeSheet by remember { mutableStateOf<SearchSheet?>(null) }
    var filtersTouched by remember { mutableStateOf(false) }

    Column(modifier = Modifier.fillMaxSize().testTag(SearchAutomation.PANEL)) {
        FilterChipsRow(
            state = state,
            filtersTouched = filtersTouched,
            onKindsClick = { activeSheet = SearchSheet.KINDS },
            onBooksClick = { activeSheet = SearchSheet.BOOKS },
            onOptionsClick = { activeSheet = SearchSheet.OPTIONS },
            onClearAll = {
                state.filters.setAvailableKindsEnabled(true) { true }
                state.filters.setAllSefarimEnabled(true)
                filtersTouched = false
                state.onFiltersChanged()
            },
        )
        SortRow(state)
        StatusSection(state)
        Box(modifier = Modifier.weight(1f)) {
            if (state.query.isBlank()) {
                RecentSearchesList(state)
            } else if (state.results.isNotEmpty()) {
                ResultsList(state)
            }
        }
    }

    activeSheet?.let { sheet ->
        ModalBottomSheet(
            onDismissRequest = { activeSheet = null },
            modifier = Modifier.testTag(SearchAutomation.SHEET),
        ) {
            CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                when (sheet) {
                    SearchSheet.KINDS -> KindsSheet(state) { filtersTouched = true }
                    SearchSheet.BOOKS -> BooksSheet(state) { filtersTouched = true }
                    SearchSheet.OPTIONS -> OptionsSheet(state)
                }
            }
        }
    }
}

private enum class SearchSheet { KINDS, BOOKS, OPTIONS }

@Composable
private fun FilterChipsRow(
    state: SearchScreenState,
    filtersTouched: Boolean,
    onKindsClick: () -> Unit,
    onBooksClick: () -> Unit,
    onOptionsClick: () -> Unit,
    onClearAll: () -> Unit,
) {
    Row(
        modifier = Modifier
            .horizontalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        FilterChip(SearchCopy.KINDS_CHIP, SearchAutomation.KINDS_TAB, onKindsClick)
        FilterChip(SearchCopy.BOOKS_CHIP, SearchAutomation.BOOKS_TAB, onBooksClick)
        FilterChip(SearchCopy.OPTIONS_CHIP, SearchAutomation.OPTIONS_TAB, onOptionsClick)
        if (filtersTouched) {
            Surface(
                shape = RoundedCornerShape(10.dp),
                color = MaterialTheme.colorScheme.surface,
                tonalElevation = 1.dp,
                modifier = Modifier.clickable(onClick = onClearAll),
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
private fun FilterChip(label: String, automationId: String, onClick: () -> Unit) {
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
            Text(label, fontSize = 13.sp)
            Text("⌄", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun SortRow(state: SearchScreenState) {
    var expanded by remember { mutableStateOf(false) }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .clickable { expanded = !expanded }
            .padding(horizontal = 16.dp, vertical = 4.dp),
    ) {
        Text(
            if (state.sorting == SearchSort.RELEVANCE) SearchCopy.SORT_RELEVANCE else SearchCopy.SORT_GENERATION,
            fontSize = 13.sp,
        )
        Text("⌄", fontSize = 13.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    if (expanded) {
        Column(modifier = Modifier.padding(horizontal = 16.dp)) {
            SortOption(SearchCopy.SORT_RELEVANCE, state.sorting == SearchSort.RELEVANCE) {
                state.sorting = SearchSort.RELEVANCE
                expanded = false
            }
            SortOption(SearchCopy.SORT_GENERATION, state.sorting == SearchSort.GENERATION) {
                state.sorting = SearchSort.GENERATION
                expanded = false
            }
        }
    }
}

@Composable
private fun SortOption(label: String, selected: Boolean, onClick: () -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(vertical = 4.dp),
    ) {
        RadioButton(selected = selected, onClick = onClick)
        Text(label, fontSize = 14.sp)
    }
}

@Composable
private fun StatusSection(state: SearchScreenState) {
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
                style = MaterialTheme.typography.bodySmall.copy(
                    textDecoration = androidx.compose.ui.text.style.TextDecoration.Underline,
                ),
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

@Composable
private fun RecentSearchesList(state: SearchScreenState) {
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
                    .clickable { state.selectRecent(phrase) }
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
