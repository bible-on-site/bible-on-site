package com.tanah.daily929.dev.tanahpedia

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.FilterChip
import androidx.compose.material3.OutlinedButton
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
import com.tanah.daily929.dev.navigation.ShellRoute

@Composable
internal fun TanahpediaCategoryScreen(
    route: ShellRoute.TanahpediaCategory,
    repository: TanahpediaRepository,
    back: () -> Unit,
    openEntry: (String) -> Unit,
    openLink: (String) -> Unit,
    modifier: Modifier,
    searchOpen: Boolean,
    showSearch: (Boolean) -> Unit,
) {
    var sub by rememberSaveable(route) { mutableStateOf(route.sub) }
    if (searchOpen) {
        TanahpediaSearchPanel(repository, listOf(sub ?: route.entityType), { showSearch(false) }, openEntry, modifier)
    } else {
        PediaCategoryContent(
            repository, route.entityType, sub, back, { showSearch(true) }, { sub = it }, openEntry, openLink, modifier,
        )
    }
}

@Composable
private fun PediaCategoryContent(
    repository: TanahpediaRepository,
    type: String,
    sub: String?,
    back: () -> Unit,
    search: () -> Unit,
    selectSub: (String?) -> Unit,
    openEntry: (String) -> Unit,
    openLink: (String) -> Unit,
    modifier: Modifier,
) {
    var intro by remember(type) { mutableStateOf<PediaHomepage?>(null) }
    var pagination by remember(type, sub) { mutableStateOf(PediaPagination()) }
    var load by remember(type, sub) { mutableStateOf<PediaLoad<Unit>>(PediaLoad.Loading) }
    var attempt by remember(type, sub) { mutableIntStateOf(0) }
    LaunchedEffect(repository, type, attempt) {
        if (intro == null) intro = (loadPedia { repository.homepage(type) } as? PediaLoad.Ready)?.value
    }
    LaunchedEffect(repository, type, sub, attempt) {
        load = PediaLoad.Loading
        load = when (val result = loadPedia { repository.page(type, sub, pagination.offset) }) {
            is PediaLoad.Ready -> {
                pagination = pagination.append(result.value)
                PediaLoad.Ready(Unit)
            }
            else -> PediaLoad.Failed
        }
    }
    Column(modifier.padding(horizontal = 16.dp)) {
        val title = TanahpediaTaxonomy.find(sub ?: type)?.label ?: type
        PediaTopBar(title, "TanahpediaCategoryMenuButton", "TanahpediaCategorySearchTitle", back, search)
        PediaCategoryFilters(type, sub, selectSub)
        LazyColumn(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            intro?.content?.takeIf { it.isNotBlank() }?.let { html ->
                item { PediaHtml(html, openLink) }
            }
            items(pagination.rows, key = { it.entityId }) { PediaEntityCard(it, openEntry) }
            item {
                PediaLoadStatus(load) { attempt++ }
                if (load is PediaLoad.Ready) {
                    if (pagination.rows.isEmpty()) PediaText("אין ערכים להצגה")
                    if (pagination.hasMore) OutlinedButton(onClick = { load = PediaLoad.Loading; attempt++ }) {
                        PediaText("טענו עוד")
                    }
                }
            }
        }
    }
}

@Composable
private fun PediaCategoryFilters(type: String, sub: String?, selectSub: (String?) -> Unit) {
    val filters = TanahpediaTaxonomy.filters(type)
    if (filters.isEmpty()) return
    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        FilterChip(sub == null, { selectSub(null) }, label = { PediaText("הכל") })
        filters.forEach { category ->
            FilterChip(sub == category.sub, { selectSub(category.sub) }, label = { PediaText(category.label) })
        }
    }
}

internal data class PediaPagination(
    val rows: List<PediaEntity> = emptyList(),
    val offset: Int = 0,
    val hasMore: Boolean = true,
) {
    fun append(next: List<PediaEntity>) = PediaPagination(
        mergePediaPage(rows, next), offset + next.size, next.size == TanahpediaRepository.PAGE_SIZE,
    )
}
