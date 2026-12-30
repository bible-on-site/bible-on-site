package com.tanah.daily929.dev.tanahpedia

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.calendar.HebrewDateFormatting
import com.tanah.daily929.dev.shell.automationResourceId

@Composable
internal fun TanahpediaLandingScreen(
    repository: TanahpediaRepository,
    back: () -> Unit,
    openEntry: (String) -> Unit,
    openCategory: (TanahpediaCategory) -> Unit,
    modifier: Modifier,
    searchOpen: Boolean,
    showSearch: (Boolean) -> Unit,
) {
    if (searchOpen) {
        TanahpediaSearchPanel(repository, emptyList(), { showSearch(false) }, openEntry, modifier)
    } else {
        TanahpediaLandingContent(repository, back, openEntry, openCategory, { showSearch(true) }, modifier)
    }
}

@Composable
private fun TanahpediaLandingContent(
    repository: TanahpediaRepository,
    back: () -> Unit,
    openEntry: (String) -> Unit,
    openCategory: (TanahpediaCategory) -> Unit,
    openSearch: () -> Unit,
    modifier: Modifier,
) {
    var load by remember { mutableStateOf<PediaLoad<PediaLanding>>(PediaLoad.Loading) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(repository, attempt) {
        load = PediaLoad.Loading
        load = loadPedia { repository.landing(System.currentTimeMillis()) }
    }
    Column(
        modifier.verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        PediaTopBar("תנכפדיה", "TanahpediaMenuButton", "TanahpediaSearchTitle", back, openSearch)
        val landing = (load as? PediaLoad.Ready)?.value
        PediaLoadStatus(load) { attempt++ }
        if (landing != null && landing.today.isNotEmpty()) {
            PediaHeading("היום בתנ\"ך - ${HebrewDateFormatting.formatDateNumber(landing.dateNumber)}")
            landing.today.forEach { PediaEntityCard(it, openEntry) }
        }
        PediaHeading("קטגוריות")
        TanahpediaTaxonomy.hierarchy.chunked(2).forEach { categories ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                categories.forEach { category ->
                    Column(Modifier.weight(1f)) {
                        PediaCategoryButton(category, landing?.counts.orEmpty(), openCategory)
                        category.children.forEach { PediaCategoryButton(it, landing?.counts.orEmpty(), openCategory) }
                    }
                }
                if (categories.size == 1) androidx.compose.foundation.layout.Spacer(Modifier.weight(1f))
            }
        }
        if (landing != null && landing.recent.isNotEmpty()) {
            PediaHeading("ערכים אחרונים")
            landing.recent.forEach { entry ->
                TextButton(onClick = { openEntry(entry.uniqueName) }) { PediaText(entry.title) }
            }
        }
    }
}

@Composable
private fun PediaCategoryButton(
    category: TanahpediaCategory,
    counts: Map<String, Int>,
    openCategory: (TanahpediaCategory) -> Unit,
) {
    val label = counts[category.key]?.let { "${category.label} ($it)" } ?: category.label
    OutlinedButton(onClick = { openCategory(category) }, modifier = Modifier.fillMaxWidth()) { PediaText(label) }
}

@Composable
internal fun PediaTopBar(
    title: String, backId: String, searchId: String?, back: () -> Unit, search: (() -> Unit)? = null,
) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
        TextButton(onClick = back, modifier = Modifier.automationResourceId(backId)) { PediaText("חזרה") }
        Column(Modifier.weight(1f)) { PediaHeading(title) }
        if (searchId != null && search != null) {
            TextButton(onClick = search, modifier = Modifier.automationResourceId(searchId)) { PediaText("חיפוש") }
        }
    }
}

@Composable
internal fun PediaEntityCard(entity: PediaEntity, openEntry: (String) -> Unit) {
    Column(Modifier.fillMaxWidth()) {
        Text(entity.entityName, style = MaterialTheme.typography.titleMedium)
        entity.linkedEntries.forEach { entry ->
            TextButton(onClick = { openEntry(entry.uniqueName) }) { PediaText(entry.title) }
        }
    }
}

@Composable
internal fun PediaLoadStatus(load: PediaLoad<*>, retry: () -> Unit) {
    when (load) {
        PediaLoad.Loading -> CircularProgressIndicator()
        PediaLoad.Failed -> {
            PediaText("לא ניתן לטעון את התוכן. בדקו את החיבור לאינטרנט.")
            OutlinedButton(onClick = retry) { PediaText("נסו שוב") }
        }
        is PediaLoad.Ready -> Unit
    }
}

@Composable
internal fun PediaHeading(text: String) {
    Text(text, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
}

@Composable
internal fun PediaText(text: String, modifier: Modifier = Modifier) {
    Text(text, modifier, style = MaterialTheme.typography.bodyMedium)
}
