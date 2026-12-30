package com.tanah.daily929.dev.tanahpedia

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.FilterChip
import androidx.compose.material3.OutlinedButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.analytics.AnalyticsScreens
import com.tanah.daily929.dev.analytics.AnalyticsVisit

internal class PediaNavigationActions(
    val back: () -> Unit,
    val openEntry: (String) -> Unit,
    val openLink: (String) -> Unit,
)

internal class PediaSearchVisibility(
    val open: Boolean,
    val show: (Boolean) -> Unit,
)

private class PediaCategoryActions(
    val navigation: PediaNavigationActions,
    val search: () -> Unit,
    val selectSub: (String?) -> Unit,
)

private data class PediaCategorySelection(val type: String, val sub: String?)

@Composable
internal fun TanahpediaCategoryScreen(
    browsing: PediaCategoryBrowsing,
    repository: TanahpediaRepository,
    navigation: PediaNavigationActions,
    search: PediaSearchVisibility,
    modifier: Modifier,
) {
    val route = browsing.route
    var sub by rememberSaveable(route) { mutableStateOf(route.sub) }
    val analyticsVisit = remember(route) { AnalyticsVisit<PediaCategorySelection>() }
    DisposableEffect(analyticsVisit) {
        analyticsVisit.begin()
        onDispose { analyticsVisit.end() }
    }
    val selection = PediaCategorySelection(route.entityType, sub)
    LaunchedEffect(analyticsVisit, selection) {
        analyticsVisit.report(selection) {
            AnalyticsScreens.forPediaCategory(selection.sub ?: selection.type)
        }
    }
    if (search.open) {
        TanahpediaSearchPanel(
            repository,
            TanahpediaTaxonomy.searchPreset(route.entityType, sub),
            { search.show(false) },
            navigation.openEntry,
            modifier,
        )
    } else {
        PediaCategoryContent(
            repository = repository,
            selection = selection,
            actions = PediaCategoryActions(navigation, { search.show(true) }, { sub = it }),
            modifier = modifier,
            listing = browsing.forFilter(sub),
        )
    }
}

@Composable
private fun PediaCategoryContent(
    repository: TanahpediaRepository,
    selection: PediaCategorySelection,
    actions: PediaCategoryActions,
    modifier: Modifier,
    listing: PediaCategoryListing,
) {
    val type = selection.type
    val sub = selection.sub
    var intro by remember(type) { mutableStateOf<PediaHomepage?>(null) }
    val pagination = listing.pagination
    val load = listing.load
    var attempt by remember(type, sub) { mutableIntStateOf(0) }
    LaunchedEffect(repository, type, attempt) {
        if (intro == null) intro = (loadPedia { repository.homepage(type) } as? PediaLoad.Ready)?.value
    }
    LaunchedEffect(repository, type, sub, attempt) {
        if (listing.load == PediaLoad.Loading) listing.fetch { repository.page(type, sub, it) }
    }
    Column(modifier.padding(horizontal = 16.dp)) {
        val title = TanahpediaTaxonomy.find(sub ?: type)?.label ?: type
        PediaTopBar(
            title,
            "TanahpediaCategoryMenuButton",
            "TanahpediaCategorySearchTitle",
            actions.navigation.back,
            actions.search,
        )
        PediaCategoryFilters(type, sub, actions.selectSub)
        LazyColumn(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            intro?.content?.takeIf { it.isNotBlank() }?.let { html ->
                item { PediaHtml(html, actions.navigation.openLink, modifier = Modifier.fillMaxWidth()) }
            }
            if (type == "PLACE") {
                item {
                    TanahpediaPlaceMapSection(repository, entryId = null, openEntry = actions.navigation.openEntry)
                }
            }
            items(pagination.rows, key = { it.entityId }) { PediaEntityCard(it, actions.navigation.openEntry) }
            item {
                PediaLoadStatus(load) { listing.load = PediaLoad.Loading; attempt++ }
                if (load is PediaLoad.Ready) {
                    if (pagination.rows.isEmpty()) PediaText("אין ערכים להצגה")
                    if (pagination.hasMore) OutlinedButton(onClick = { listing.load = PediaLoad.Loading; attempt++ }) {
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
