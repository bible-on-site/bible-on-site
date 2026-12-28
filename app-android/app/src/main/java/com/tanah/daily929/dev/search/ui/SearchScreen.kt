package com.tanah.daily929.dev.search.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.SoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.search.SearchFilterState
import com.tanah.daily929.dev.search.SearchSelectionSummary
import com.tanah.daily929.dev.search.SearchSort
import com.tanah.daily929.dev.shell.DismissDialogOnEscape

/**
 * The unified search surface — the Compose port of the reference
 * FloatingSearchBar's full experience: header, filter chips, sort row,
 * status line, availability copy with the perushim-download link, history
 * and results lists, and the four filter sheets. RTL is forced locally so
 * the surface reads correctly regardless of the host layout direction.
 */

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun SearchScreen(
    state: SearchScreenState,
    modifier: Modifier = Modifier,
    onCloseSearch: () -> Unit = state::close,
) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        Column(
            modifier = modifier
                .fillMaxSize()
                .background(MaterialTheme.colorScheme.surface)
                .semantics { testTagsAsResourceId = true },
        ) {
            SearchHeader(state, onCloseSearch)
            if (state.isPanelOpen) {
                SearchPanel(state)
            }
        }
    }
}

@Composable
private fun SearchHeader(state: SearchScreenState, onCloseSearch: () -> Unit) {
    val focusRequester = remember { FocusRequester() }
    val keyboardController = LocalSoftwareKeyboardController.current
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
            SearchNavigationButton(state, onCloseSearch)
            SearchQueryField(state, focusRequester, keyboardController, Modifier.weight(1f))
            if (state.query.isNotEmpty()) {
                SearchClearButton(state)
            }
        }
    }
    LaunchedEffect(state.isPanelOpen) {
        if (state.isPanelOpen && state.query.isBlank()) {
            focusRequester.requestFocus()
        }
    }
}

@Composable
private fun SearchNavigationButton(state: SearchScreenState, onCloseSearch: () -> Unit) {
    val description = if (state.isPanelOpen) SearchCopy.CLOSE_SEARCH else "פתיחת החיפוש"
    IconButton(
        onClick = { if (state.isPanelOpen) onCloseSearch() else state.open() },
        modifier = Modifier.semantics {
            testTag = SearchAutomation.NAVIGATION_BUTTON
            contentDescription = description
        },
    ) {
        Text(
            "←",
            fontSize = 22.sp,
            modifier = Modifier.clearAndSetSemantics {},
        )
    }
}

@Composable
private fun SearchQueryField(
    state: SearchScreenState,
    focusRequester: FocusRequester,
    keyboardController: SoftwareKeyboardController?,
    modifier: Modifier = Modifier,
) {
    TextField(
        value = state.query,
        onValueChange = { state.onQueryChange(it) },
        placeholder = { Text(state.placeholder) },
        singleLine = true,
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
        keyboardActions = KeyboardActions(
            onSearch = {
                state.submit()
                keyboardController?.hide()
            },
        ),
        colors = TextFieldDefaults.colors(
            focusedContainerColor = Color.Transparent,
            unfocusedContainerColor = Color.Transparent,
            focusedIndicatorColor = Color.Transparent,
            unfocusedIndicatorColor = Color.Transparent,
        ),
        modifier = modifier
            .focusRequester(focusRequester)
            .testTag(SearchAutomation.INPUT),
    )
}

@Composable
private fun SearchClearButton(state: SearchScreenState) {
    IconButton(
        onClick = { state.onQueryChange("") },
        modifier = Modifier.semantics {
            testTag = SearchAutomation.CLEAR_BUTTON
            contentDescription = SearchCopy.CLEAR_SEARCH
        },
    ) {
        Text(
            "×",
            fontSize = 22.sp,
            modifier = Modifier.clearAndSetSemantics {},
        )
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SearchPanel(state: SearchScreenState) {
    var activeSheet by rememberSaveable { mutableStateOf<SearchSheet?>(null) }
    var kindsExplicit by rememberSaveable { mutableStateOf(false) }
    var booksExplicit by rememberSaveable { mutableStateOf(false) }
    var optionsExplicit by rememberSaveable { mutableStateOf(false) }
    val keyboardController = LocalSoftwareKeyboardController.current

    fun openSheet(sheet: SearchSheet) {
        keyboardController?.hide()
        activeSheet = sheet
    }

    val summaries = panelSummaries(state, kindsExplicit, booksExplicit, optionsExplicit)

    Column(modifier = Modifier.fillMaxSize().testTag(SearchAutomation.PANEL)) {
        FilterChipsRow(
            summaries = FilterChipSummaries(
                kinds = summaries.kinds,
                books = summaries.books,
                options = summaries.options,
                clearVisible = summaries.clearVisible,
            ),
            actions = FilterChipActions(
                kindsClick = { openSheet(SearchSheet.KINDS) },
                booksClick = { openSheet(SearchSheet.BOOKS) },
                optionsClick = { openSheet(SearchSheet.OPTIONS) },
                clearAllClick = {
                    state.onFiltersChanged(reset = true)
                    kindsExplicit = false
                    booksExplicit = false
                    optionsExplicit = false
                },
            ),
        )
        SortRow(state) { openSheet(SearchSheet.SORT) }
        StatusSection(state)
        Box(modifier = Modifier.weight(1f)) {
            if (state.query.isBlank()) {
                RecentSearchesList(state)
            } else if (state.results.isNotEmpty()) {
                ResultsList(state)
            }
        }
    }

    SearchSheetHost(
        sheet = activeSheet,
        state = state,
        actions = SearchSheetActions(
            dismiss = { activeSheet = null },
            kindsEdited = { kindsExplicit = true },
            booksEdited = { booksExplicit = true },
            optionsEdited = { optionsExplicit = true },
        ),
    )
}

/** One frame's derived filter-chip copy and clear-all visibility. */
private data class SearchPanelSummaries(
    val kinds: String,
    val books: String,
    val options: String,
    val clearVisible: Boolean,
)

/** Enabled sefarim paired with catalog names — unknown names never fabricate selection copy. */
internal fun selectedBookPairs(
    filters: SearchFilterState,
    seferNameLookup: ((Int) -> String?)?,
): List<Pair<Int, String>> = (SearchFilterState.FIRST_SEFER_ID..SearchFilterState.LAST_SEFER_ID)
    .filter { filters.isSeferEnabled(it) }
    .mapNotNull { seferId -> seferNameLookup?.invoke(seferId)?.let { seferId to it } }

/** Derives all summaries from the current filter snapshot in one pass. */
private fun panelSummaries(
    state: SearchScreenState,
    kindsExplicit: Boolean,
    booksExplicit: Boolean,
    optionsExplicit: Boolean,
): SearchPanelSummaries {
    // The imperative filter controller publishes mutations through this tick.
    state.filterVersion
    val selectedKindNames = state.filters.scope.visibleKinds()
        .filter { state.filters.isKindEnabled(it) }
        .map { it.hebrewName }
    val selectedBooks = selectedBookPairs(state.filters, state.seferNameLookup)
    return SearchPanelSummaries(
        kinds = SearchSelectionSummary.describe(
            selected = selectedKindNames,
            defaultText = SearchCopy.KINDS_CHIP,
            explicitSelection = kindsExplicit,
        ),
        books = SearchSelectionSummary.books(
            selected = selectedBooks,
            explicitSelection = booksExplicit,
            groups = SEFER_GROUPS.map { it.header to (it.first..it.last) },
        ),
        options = if (optionsExplicit) SearchCopy.resultsCount(state.resultsLimit) else SearchCopy.OPTIONS_CHIP,
        clearVisible = kindsExplicit || booksExplicit || optionsExplicit || state.sorting != SearchSort.RELEVANCE,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SearchSheetHost(
    sheet: SearchSheet?,
    state: SearchScreenState,
    actions: SearchSheetActions,
) {
    sheet ?: return
    ModalBottomSheet(onDismissRequest = actions.dismiss) {
        DismissDialogOnEscape(actions.dismiss)
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .semantics { testTagsAsResourceId = true }
                    .testTag(SearchAutomation.SHEET),
            ) {
                SheetHeader(sheetTitle(sheet), actions.dismiss)
                when (sheet) {
                    SearchSheet.KINDS -> KindsSheet(state) { actions.kindsEdited() }
                    SearchSheet.BOOKS -> BooksSheet(state) { actions.booksEdited() }
                    SearchSheet.OPTIONS -> OptionsSheet(state) { actions.optionsEdited() }
                    SearchSheet.SORT -> SortSheet(state, actions.dismiss)
                }
            }
        }
    }
}

/** User actions owned by the search-sheet host. */
private data class SearchSheetActions(
    val dismiss: () -> Unit,
    val kindsEdited: () -> Unit,
    val booksEdited: () -> Unit,
    val optionsEdited: () -> Unit,
)

private enum class SearchSheet { KINDS, BOOKS, OPTIONS, SORT }

private fun sheetTitle(sheet: SearchSheet): String = when (sheet) {
    SearchSheet.KINDS -> SearchCopy.KINDS_CHIP
    SearchSheet.BOOKS -> SearchCopy.BOOKS_CHIP
    SearchSheet.OPTIONS -> SearchCopy.OPTIONS_CHIP
    SearchSheet.SORT -> SearchCopy.SORT_SHEET_TITLE
}
