package com.tanah.daily929.dev.tanahpedia

import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.FilterChip
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.shell.automationResourceId
import kotlinx.coroutines.delay

@Composable
internal fun TanahpediaSearchPanel(
    repository: TanahpediaRepository,
    initialCategories: List<String>,
    back: () -> Unit,
    openEntry: (String) -> Unit,
    modifier: Modifier,
) {
    var phrase by rememberSaveable { mutableStateOf("") }
    val all = TanahpediaTaxonomy.all.map { it.key }
    var selected by rememberSaveable { mutableStateOf(ArrayList(initialCategories.ifEmpty { all })) }
    var filtersOpen by rememberSaveable { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    val query = phrase.trim()
    var results by remember(query, selected, attempt) {
        mutableStateOf<PediaLoad<List<PediaSearchHit>>>(PediaLoad.Loading)
    }
    LaunchedEffect(query, selected, attempt) {
        if (query.isNotEmpty()) {
            delay(SEARCH_DEBOUNCE_MILLIS)
            results = loadPedia {
                if (selected.isEmpty()) emptyList()
                else repository.search(query, selected.takeUnless { it.size == all.size })
            }
        }
    }
    Column(modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        TextButton(onClick = back, modifier = Modifier.automationResourceId("TanahpediaSearchNavigationButton")) {
            PediaText("חזרה")
        }
        OutlinedTextField(
            value = phrase,
            onValueChange = { phrase = it },
            modifier = Modifier.fillMaxWidth().automationResourceId("TanahpediaSearchInput"),
            textStyle = MaterialTheme.typography.bodyLarge,
            placeholder = { PediaText("חיפוש בתנכפדיה") },
            singleLine = true,
            trailingIcon = {
                if (phrase.isNotEmpty()) {
                    TextButton(
                        onClick = { phrase = "" },
                        modifier = Modifier.automationResourceId("ClearTanahpediaSearchButton"),
                    ) { PediaText("ניקוי") }
                }
            },
        )
        Row(Modifier.automationResourceId("TanahpediaSearchFilterChips")) {
            FilterChip(
                selected = filtersOpen,
                onClick = { filtersOpen = !filtersOpen },
                label = {
                    PediaText(
                        if (selected.size == all.size) "כל הקטגוריות" else "קטגוריות (${selected.size})",
                        Modifier.automationResourceId("TanahpediaSearchKindsSummary"),
                    )
                },
                modifier = Modifier.automationResourceId("TanahpediaSearchKindsTab"),
            )
        }
        if (filtersOpen) PediaSearchFilters(selected, { selected = ArrayList(it) })
        if (query.isNotEmpty()) PediaSearchResults(results, { attempt++ }, openEntry)
    }
}

@Composable
private fun PediaSearchFilters(selected: List<String>, select: (List<String>) -> Unit) {
    val all = TanahpediaTaxonomy.all.map { it.key }
    Column(Modifier.automationResourceId("TanahpediaSearchSheet").heightIn(max = 240.dp)
        .verticalScroll(rememberScrollState())) {
        FilterChip(
            selected.size == all.size, { select(all) }, label = { PediaText("בחר הכל") },
            modifier = Modifier.automationResourceId("TanahpediaKindAll"),
        )
        TanahpediaTaxonomy.hierarchy.forEach { category ->
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                (listOf(category) + category.children).forEach { item ->
                    val active = item.key in selected
                    FilterChip(
                        selected = active,
                        onClick = { select(togglePediaSearchFilter(selected, category, item)) },
                        label = { PediaText(item.label) },
                        modifier = Modifier.automationResourceId("TanahpediaKind${item.key}"),
                    )
                }
            }
        }
    }
}

internal fun togglePediaSearchFilter(
    selected: List<String>,
    parent: TanahpediaCategory,
    item: TanahpediaCategory,
): List<String> {
    val keys = listOf(item.key) + item.children.map { it.key }
    val changed = if (item.key in selected) selected - keys.toSet() else selected + keys
    val scoped = if (item != parent && item.key !in changed) changed - parent.key else changed
    return scoped.distinct()
}

@Composable
private fun PediaSearchResults(
    results: PediaLoad<List<PediaSearchHit>>,
    retry: () -> Unit,
    openEntry: (String) -> Unit,
) {
    val hits = (results as? PediaLoad.Ready)?.value.orEmpty()
    val status = when (results) {
        PediaLoad.Loading -> "מתבצע חיפוש"
        PediaLoad.Failed -> "החיפוש אינו זמין"
        is PediaLoad.Ready -> if (hits.isEmpty()) "לא נמצאו תוצאות" else "${hits.size} תוצאות"
    }
    PediaText(status, Modifier.automationResourceId("TanahpediaSearchStatus"))
    if (results !is PediaLoad.Ready) PediaLoadStatus(results, retry)
    LazyColumn(Modifier.automationResourceId("TanahpediaSearchResults")) {
        items(hits) { hit ->
            Column(Modifier.fillMaxWidth().clickable { openEntry(hit.uniqueName) }.padding(vertical = 12.dp)) {
                Text(
                    hit.title, Modifier.automationResourceId("TanahpediaSearchResultTitle"),
                    style = MaterialTheme.typography.titleMedium,
                )
                hit.excerpt?.let { PediaText(it) }
            }
        }
    }
}

private const val SEARCH_DEBOUNCE_MILLIS = 250L
