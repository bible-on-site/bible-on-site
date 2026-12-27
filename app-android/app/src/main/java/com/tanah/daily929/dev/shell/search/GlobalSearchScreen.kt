package com.tanah.daily929.dev.shell.search

import android.text.Html
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.composition.AndroidReaderGraphQLFactory
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.reader.perushim.AndroidPerushimEnvironment
import com.tanah.daily929.dev.reader.perushim.ReadingTimeFormatter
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
    perushim: AndroidPerushimEnvironment?,
    capsuleVisible: Boolean,
    onOpenHit: (GlobalSearchHit) -> Unit,
) {
    val context = LocalContext.current
    val focus = LocalFocusManager.current
    val index = rememberSearchIndex(catalog, starter)
    val repository = remember(context.applicationContext) { createTanahpediaRepository(context) }
    val articleService = remember(context.applicationContext) { AndroidReaderGraphQLFactory.create(context) }
    val history = remember(context) { GlobalSearchHistory(AndroidPreferenceKeyValueStore(context)) }
    var recent by remember(history) { mutableStateOf(history.read()) }
    var phrase by rememberSaveable { mutableStateOf("") }
    var limit by rememberSaveable { mutableIntStateOf(PAGE_SIZE) }
    var enabled by rememberSaveable { mutableIntStateOf(GlobalSearchKind.entries.sumOf { it.flag }) }
    val kinds = remember(enabled) { GlobalSearchKind.entries.filterTo(mutableSetOf()) { enabled and it.flag != 0 } }
    val matches = rememberSearchMatches(index, phrase, kinds)
    val content = rememberContentSearchMatches(catalog, perushim, phrase, kinds)
    val remote = rememberTanahpediaMatches(repository, phrase, GlobalSearchKind.TANAHPEDIA in kinds)
    val (articles, loadMoreArticles) = rememberArticleSearch(articleService, phrase, GlobalSearchKind.ARTICLE in kinds)
    val onQueryChanged: (String) -> Unit = { query ->
        phrase = query
        limit = PAGE_SIZE
    }

    GlobalSearchLayout(capsuleVisible) {
        SearchField(phrase, onQueryChanged) {
            recent = history.record(phrase)
            focus.clearFocus()
        }
        SearchKinds(kinds) { enabled = enabled xor it.flag }
        if (catalog == null && GlobalSearchKind.PEREK in kinds) SearchLabel("קטלוג הפרקים אינו זמין כרגע")
        if (matches == null) {
            SearchLabel("מחפש...", Modifier.automationResourceId("SearchStatus"))
        } else {
            val local = matches + content.verses.hits + content.notes.hits
            val moreLocal = local.size > limit && limit < MAX_LOCAL_SEARCH_RESULTS
            val visible = visibleGlobalSearchHits(local, (remote as? PediaLoad.Ready)?.value.orEmpty(), limit, kinds)
            key(phrase) {
                SearchResultList(
                    hits = mergeArticleSearchHits(visible, articles.hits, phrase),
                    statuses = listOfNotNull(
                        content.verses.status, content.notes.status, remote.tanahpediaStatus(), articles.status,
                    ),
                    recent = if (phrase.isBlank()) recent else emptyList(),
                    moreLabel = moreResultsLabel(moreLocal, articles.canLoadMore, articles.failed),
                    actions = SearchResultActions(
                        onRecent = onQueryChanged,
                        onMore = {
                            if (moreLocal) limit = (limit + PAGE_SIZE).coerceAtMost(MAX_LOCAL_SEARCH_RESULTS)
                            loadMoreArticles()
                        },
                        onHit = { hit ->
                            recent = history.record(phrase)
                            focus.clearFocus()
                            onOpenHit(hit)
                        },
                        onSettings = { focus.clearFocus(); onOpenHit(preferencesHit) },
                    ),
                )
            }
        }
    }
}

private val preferencesHit = GlobalSearchHit(
    "הגדרות", "", ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PREFERENCES),
)

private fun moreResultsLabel(moreLocal: Boolean, moreArticles: Boolean, articlesFailed: Boolean): String? = when {
    moreLocal || (moreArticles && !articlesFailed) -> "תוצאות נוספות"
    moreArticles -> "נסה שוב"
    else -> null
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
        matches = index?.let { withContext(Dispatchers.Default) { it.find(phrase, kinds) } }
    }
    return matches
}

@Composable
private fun SearchField(phrase: String, onQueryChanged: (String) -> Unit, onSubmit: () -> Unit) {
    val requester = remember { FocusRequester() }
    LaunchedEffect(requester) { requester.requestFocus() }
    Column(Modifier.padding(horizontal = 20.dp)) {
        Text(
            text = "חיפוש כללי",
            style = MaterialTheme.typography.headlineSmall,
            modifier = Modifier.semantics { heading() },
        )
        OutlinedTextField(
            value = phrase,
            onValueChange = onQueryChanged,
            label = { Text("מסך, רב, פרק, פסוק, פירוש, מאמר או תנכפדיה") },
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = 12.dp)
                .focusRequester(requester)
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

private class SearchResultActions(
    val onRecent: (String) -> Unit,
    val onMore: () -> Unit,
    val onHit: (GlobalSearchHit) -> Unit,
    val onSettings: () -> Unit,
)

@Composable
private fun SearchResultList(
    hits: List<GlobalSearchHit>,
    statuses: List<String>,
    recent: List<String>,
    moreLabel: String?,
    actions: SearchResultActions,
) {
    LazyColumn(Modifier.fillMaxWidth().automationResourceId("SearchResults")) {
        if (recent.isNotEmpty()) {
            item { SearchLabel("חיפושים אחרונים") }
            items(recent, key = { it }) { query ->
                ListItem(
                    modifier = Modifier.clickable(role = Role.Button) { actions.onRecent(query) },
                ) {
                    Text(query, Modifier.automationResourceId("RecentSearchPhrase"))
                }
            }
            if (hits.isNotEmpty()) item { SearchLabel("מסכים מוצעים") }
        }
        val status = statuses.takeIf { it.isNotEmpty() }?.joinToString("\n")
            ?: "לא נמצאו תוצאות".takeIf { hits.isEmpty() }
        if (status != null) {
            item { SearchLabel(status, Modifier.automationResourceId("SearchStatus")) }
        }
        if (PERUSH_DOWNLOAD_HINT in statuses) {
            item { TextButton(onClick = actions.onSettings) { Text("להגדרות פירושים") } }
        }
        items(hits) { hit -> SearchResultRow(hit) { actions.onHit(hit) } }
        if (moreLabel != null) {
            item {
                TextButton(onClick = actions.onMore, modifier = Modifier.padding(horizontal = 12.dp)) {
                    Text(moreLabel)
                }
            }
        }
    }
}

@Composable
private fun SearchResultRow(hit: GlobalSearchHit, onClick: () -> Unit) {
    val readingTime = ReadingTimeFormatter.formatReadingTimeLabel(hit.readingMetric?.estimatedSeconds)
    ListItem(
        overlineContent = { Text(hit.kind.label, color = MaterialTheme.colorScheme.primary) },
        supportingContent = if (hit.subtitle.isNotBlank() || readingTime != null) {
            {
                Column {
                    if (hit.subtitle.isNotBlank()) {
                        Text(buildAnnotatedString {
                            append(hit.subtitle)
                            hit.snippetMatch?.let {
                                addStyle(SpanStyle(fontWeight = FontWeight.Bold), it.first, it.last + 1)
                            }
                        })
                    }
                    readingTime?.let { Text(it) }
                }
            }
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
internal const val SEARCH_DEBOUNCE_MS = 250L
