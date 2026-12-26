package com.tanah.daily929.dev.shell.search

import android.text.Html
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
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
import androidx.compose.material3.FilterChip
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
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
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.tanahpedia.PediaLoad
import com.tanah.daily929.dev.tanahpedia.TanahpediaRepository
import com.tanah.daily929.dev.tanahpedia.createTanahpediaRepository
import com.tanah.daily929.dev.tanahpedia.loadPedia
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

@Composable
internal fun GlobalSearchScreen(
    catalog: PerekCatalog?,
    starter: GetStarterOperation.StarterSnapshot?,
    capsuleVisible: Boolean,
    onOpenHit: (GlobalSearchHit) -> Unit,
) {
    val context = LocalContext.current
    val focus = LocalFocusManager.current
    val index = rememberSearchIndex(catalog, starter)
    val repository = remember(context.applicationContext) { createTanahpediaRepository(context) }
    val history = remember(context) { GlobalSearchHistory(AndroidPreferenceKeyValueStore(context)) }
    var recent by remember(history) { mutableStateOf(history.read()) }
    var phrase by rememberSaveable { mutableStateOf("") }
    var limit by rememberSaveable { mutableIntStateOf(PAGE_SIZE) }
    var enabled by rememberSaveable { mutableIntStateOf(GlobalSearchKind.entries.sumOf { it.flag }) }
    val kinds = remember(enabled) { GlobalSearchKind.entries.filterTo(mutableSetOf()) { enabled and it.flag != 0 } }
    val matches = rememberSearchMatches(index, phrase, kinds)
    val remote = rememberTanahpediaMatches(repository, phrase, GlobalSearchKind.TANAHPEDIA in kinds)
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
            SearchKinds(kinds) { enabled = enabled xor it.flag }
            if (catalog == null && GlobalSearchKind.PEREK in kinds) {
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
                        kinds = kinds,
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
private fun rememberSearchIndex(
    catalog: PerekCatalog?,
    starter: GetStarterOperation.StarterSnapshot?,
): GlobalSearchIndex? = produceState<GlobalSearchIndex?>(null, catalog, starter) {
    value = withContext(Dispatchers.Default) {
        GlobalSearchIndex(catalog, starter) { Html.fromHtml(it, Html.FROM_HTML_MODE_COMPACT).toString().trim() }
    }
}.value

@Composable
private fun SearchKinds(kinds: Set<GlobalSearchKind>, toggle: (GlobalSearchKind) -> Unit) {
    FlowRow(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        GlobalSearchKind.entries.forEach { kind ->
            FilterChip(
                selected = kind in kinds,
                onClick = { toggle(kind) },
                label = { Text(kind.label, style = MaterialTheme.typography.labelLarge) },
            )
        }
    }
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
private fun rememberSearchMatches(
    index: GlobalSearchIndex?,
    phrase: String,
    kinds: Set<GlobalSearchKind>,
): List<GlobalSearchHit>? {
    var matches by remember(index, phrase, kinds) { mutableStateOf<List<GlobalSearchHit>?>(null) }
    LaunchedEffect(index, phrase, kinds) {
        if (phrase.isNotBlank()) {
            delay(SEARCH_DEBOUNCE_MS)
        }
        matches = index?.let { withContext(Dispatchers.Default) { it.find(phrase, kinds) } }
    }
    return matches
}

@Composable
private fun SearchField(phrase: String, onQueryChanged: (String) -> Unit, onSubmit: () -> Unit) {
    Column(Modifier.padding(horizontal = 20.dp)) {
        Text(
            text = "חיפוש כללי",
            style = MaterialTheme.typography.headlineSmall,
            modifier = Modifier.semantics { heading() },
        )
        OutlinedTextField(
            value = phrase,
            onValueChange = onQueryChanged,
            label = { Text("מסך, פרק, רב, מאמר או תנכפדיה") },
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
    kinds: Set<GlobalSearchKind>,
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
            if (localMatches.isNotEmpty()) item { SearchLabel("מסכים מוצעים") }
        }
        val visibleHits = visibleGlobalSearchHits(localMatches, tanahpediaMatches, limit, kinds)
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
        overlineContent = { Text(hit.kind.label, color = MaterialTheme.colorScheme.primary) },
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
