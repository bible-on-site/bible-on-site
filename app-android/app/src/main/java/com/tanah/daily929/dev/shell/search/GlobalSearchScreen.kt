package com.tanah.daily929.dev.shell.search

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.ListItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.tanahpedia.PediaLoad
import com.tanah.daily929.dev.tanahpedia.TanahpediaRepository
import com.tanah.daily929.dev.tanahpedia.createTanahpediaRepository
import com.tanah.daily929.dev.tanahpedia.loadPedia
import kotlinx.coroutines.delay

@Composable
internal fun rememberGlobalSearchState(stack: List<ShellRoute>): SaveableStateHolder {
    val holder = rememberSaveableStateHolder()
    val retainedDepths = remember { mutableSetOf<Int>() }
    val depths = stack.mapIndexedNotNull { index, route ->
        if (route == ShellRoute.HomeSearch) index + 1 else null
    }.toSet()
    SideEffect {
        (retainedDepths - depths).forEach(holder::removeState)
        retainedDepths.clear()
        retainedDepths.addAll(depths)
    }
    return holder
}

@Composable
internal fun GlobalSearchScreen(
    catalog: PerekCatalog?,
    capsuleVisible: Boolean,
    onOpenHit: (GlobalSearchHit) -> Unit,
) {
    val context = LocalContext.current
    val focus = LocalFocusManager.current
    val index = remember(catalog) { GlobalSearchIndex(catalog) }
    val repository = remember(context.applicationContext) { createTanahpediaRepository(context) }
    val history = remember(context) { GlobalSearchHistory(AndroidPreferenceKeyValueStore(context)) }
    var recent by remember(history) { mutableStateOf(history.read()) }
    var phrase by rememberSaveable { mutableStateOf("") }
    var limit by rememberSaveable { mutableIntStateOf(PAGE_SIZE) }
    var includeTanahpedia by rememberSaveable { mutableStateOf(true) }
    val matches = rememberSearchMatches(index, phrase)
    val remote = rememberTanahpediaMatches(repository, phrase, includeTanahpedia)
    val onQueryChanged: (String) -> Unit = { query ->
        phrase = query
        limit = PAGE_SIZE
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .imePadding()
            .padding(top = if (capsuleVisible) CAPSULE_CLEARANCE_DP.dp else 20.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(Modifier.widthIn(max = CONTENT_WIDTH_DP.dp).fillMaxWidth()) {
            SearchField(phrase, onQueryChanged) {
                recent = history.record(phrase)
                focus.clearFocus()
            }
            TanahpediaSearchKind(includeTanahpedia) { includeTanahpedia = !includeTanahpedia }
            if (catalog == null) {
                SearchLabel("קטלוג הפרקים אינו זמין כרגע")
            }
            if (matches == null) {
                SearchLabel("מחפש...", Modifier.automationResourceId("SearchStatus"))
            } else {
                key(phrase) {
                    SearchResultList(
                        localMatches = matches,
                        tanahpediaMatches = (remote as? PediaLoad.Ready)?.value.orEmpty(),
                        remoteStatus = remote.tanahpediaStatus(),
                        limit = limit,
                        recent = if (phrase.isBlank()) recent else emptyList(),
                        onRecent = onQueryChanged,
                        onMore = { limit = (limit + PAGE_SIZE).coerceAtMost(MAX_RESULTS) },
                        onHit = { hit ->
                            recent = history.record(phrase)
                            focus.clearFocus()
                            onOpenHit(hit)
                        },
                    )
                }
            }
        }
    }
}

@Composable
private fun TanahpediaSearchKind(selected: Boolean, toggle: () -> Unit) {
    FilterChip(
        selected = selected,
        onClick = toggle,
        label = { Text("תנכפדיה", style = MaterialTheme.typography.labelLarge) },
        modifier = Modifier.padding(horizontal = 20.dp),
    )
}

private fun PediaLoad<*>.tanahpediaStatus() = when (this) {
    PediaLoad.Loading -> "מחפש בתנכפדיה..."
    PediaLoad.Failed -> "חיפוש תנכפדיה אינו זמין כרגע"
    is PediaLoad.Ready -> null
}

@Composable
private fun rememberTanahpediaMatches(
    repository: TanahpediaRepository,
    phrase: String,
    enabled: Boolean,
): PediaLoad<List<GlobalSearchHit>> {
    val query = phrase.trim()
    if (query.isEmpty() || !enabled) return PediaLoad.Ready(emptyList())
    var matches by remember(repository, query) { mutableStateOf<PediaLoad<List<GlobalSearchHit>>>(PediaLoad.Loading) }
    LaunchedEffect(repository, query) {
        delay(SEARCH_DEBOUNCE_MS)
        matches = loadPedia { repository.search(query, null).toGlobalSearchHits() }
    }
    return matches
}

@Composable
private fun rememberSearchMatches(index: GlobalSearchIndex, phrase: String): List<GlobalSearchHit>? {
    var matches by remember(index, phrase) { mutableStateOf<List<GlobalSearchHit>?>(null) }
    LaunchedEffect(index, phrase) {
        if (phrase.isNotBlank()) {
            delay(SEARCH_DEBOUNCE_MS)
        }
        matches = index.find(phrase)
    }
    return matches
}

@Composable
private fun SearchField(phrase: String, onQueryChanged: (String) -> Unit, onSubmit: () -> Unit) {
    Column(Modifier.padding(horizontal = 20.dp)) {
        Text(
            text = "חיפוש מסכים ופרקים",
            style = MaterialTheme.typography.headlineSmall,
            modifier = Modifier.semantics { heading() },
        )
        OutlinedTextField(
            value = phrase,
            onValueChange = onQueryChanged,
            label = { Text("שם מסך, מקור, כותרת פרק או ערך בתנכפדיה") },
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = 12.dp)
                .automationResourceId("PerekSearchInput"),
            singleLine = true,
            keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
            keyboardActions = KeyboardActions(onSearch = { onSubmit() }),
            trailingIcon = if (phrase.isNotEmpty()) {
                {
                    TextButton(
                        onClick = { onQueryChanged("") },
                        modifier = Modifier.automationResourceId("ClearSearchButton"),
                    ) { Text("ניקוי") }
                }
            } else {
                null
            },
        )
    }
}

@Composable
private fun SearchResultList(
    localMatches: List<GlobalSearchHit>,
    tanahpediaMatches: List<GlobalSearchHit>,
    remoteStatus: String?,
    limit: Int,
    recent: List<String>,
    onRecent: (String) -> Unit,
    onMore: () -> Unit,
    onHit: (GlobalSearchHit) -> Unit,
) {
    LazyColumn(Modifier.fillMaxWidth().automationResourceId("SearchResults")) {
        if (recent.isNotEmpty()) {
            item { SearchLabel("חיפושים אחרונים") }
            items(recent, key = { it }) { query ->
                ListItem(
                    modifier = Modifier.clickable(role = Role.Button) { onRecent(query) },
                ) {
                    Text(query, Modifier.automationResourceId("RecentSearchPhrase"))
                }
            }
            item { SearchLabel("מסכים מוצעים") }
        }
        val visibleHits = visibleGlobalSearchHits(localMatches, tanahpediaMatches, limit)
        val status = remoteStatus ?: "לא נמצאו תוצאות".takeIf { visibleHits.isEmpty() }
        if (status != null) {
            item { SearchLabel(status, Modifier.automationResourceId("SearchStatus")) }
        }
        items(visibleHits) { hit -> SearchResultRow(hit) { onHit(hit) } }
        if (localMatches.size > limit && limit < MAX_RESULTS) {
            item {
                TextButton(onClick = onMore, modifier = Modifier.padding(horizontal = 12.dp)) {
                    Text("תוצאות נוספות")
                }
            }
        }
    }
}

@Composable
private fun SearchResultRow(hit: GlobalSearchHit, onClick: () -> Unit) {
    ListItem(
        overlineContent = {
            val kind = when {
                hit.isPerek -> "פרק"
                hit.isTanahpedia -> "תנכפדיה"
                else -> "מסך"
            }
            Text(kind, color = MaterialTheme.colorScheme.primary)
        },
        supportingContent = if (hit.subtitle.isNotBlank()) {
            { Text(hit.subtitle) }
        } else {
            null
        },
        modifier = Modifier.clickable(role = Role.Button, onClick = onClick),
    ) {
        Text(hit.title, modifier = Modifier.automationResourceId("SearchResultTitle"))
    }
}

@Composable
private fun SearchLabel(text: String, modifier: Modifier = Modifier) {
    Text(
        text = text,
        style = MaterialTheme.typography.labelLarge,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = modifier
            .padding(horizontal = 20.dp, vertical = 12.dp)
            .semantics { liveRegion = LiveRegionMode.Polite },
    )
}

private const val PAGE_SIZE = 10
private const val MAX_RESULTS = 50
private const val SEARCH_DEBOUNCE_MS = 250L
private const val CAPSULE_CLEARANCE_DP = 64
private const val CONTENT_WIDTH_DP = 680
