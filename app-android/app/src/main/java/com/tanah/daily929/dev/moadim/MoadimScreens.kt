package com.tanah.daily929.dev.moadim

import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.shell.DivisionReaderActions
import com.tanah.daily929.dev.shell.DivisionReaderControl
import com.tanah.daily929.dev.shell.DivisionReaderControls
import com.tanah.daily929.dev.shell.DivisionReaderLabels
import com.tanah.daily929.dev.shell.DivisionStep
import com.tanah.daily929.dev.shell.DivisionVerseActions
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.divisionReaderSwipe
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun MoadimListScreen(
    repository: MoadimRepository,
    capsuleVisible: Boolean,
    catalogueScrollState: LazyListState,
    openMoed: (String) -> Unit,
) {
    var revision by remember { mutableIntStateOf(0) }
    val state by produceState(MoadimState<MoadimCatalogue>(loading = true), repository, revision) {
        val cached = withContext(Dispatchers.IO) { repository.cachedCatalogue() }
        value = MoadimState(cached, loading = true)
        value = withContext(Dispatchers.IO) { repository.refreshCatalogue() }
    }
    RetryCatalogueOnReturn(state.failed) { revision++ }
    val groups = remember(state.content) { state.content?.months().orEmpty() }
    val listState = if (state.loading && state.content == null) rememberLazyListState() else catalogueScrollState
    MoadimPage(capsuleVisible, listState = listState) {
        item {
            Heading("מועדים על הפרק")
            RefreshControls(state, "לא הצלחנו לעדכן את רשימת המועדים") { revision++ }
            if (groups.isEmpty() && !state.loading) {
                Text("אין מועדים להצגה", Modifier.automationResourceId("MoadimEmptyLabel"))
            }
        }
        groups.forEach { (month, occasions) ->
            item { Heading(month) }
            items(occasions) { moed -> MoedCard(moed) { openMoed(moed.slug) } }
        }
    }
}

@Composable
private fun RetryCatalogueOnReturn(failed: Boolean, retry: () -> Unit) {
    val manager = LocalContext.current.getSystemService(ConnectivityManager::class.java)
    val connected by produceState(false, manager) {
        if (manager == null) return@produceState
        val callback = object : ConnectivityManager.NetworkCallback() {
            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) {
                value = capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
            }

            override fun onLost(network: Network) {
                value = false
            }
        }
        manager.registerDefaultNetworkCallback(callback)
        awaitDispose { manager.unregisterNetworkCallback(callback) }
    }
    val focused = LocalWindowInfo.current.isWindowFocused
    LaunchedEffect(focused) {
        if (failed && focused) retry()
    }
    LaunchedEffect(connected) {
        if (failed && connected) retry()
    }
}

@Composable
private fun MoedCard(moed: Moed, open: () -> Unit) {
    OutlinedCard(onClick = open, modifier = Modifier.fillMaxWidth().automationResourceId("MoedName")) {
        Column(Modifier.padding(16.dp)) {
            Text(moed.name, style = MaterialTheme.typography.titleMedium)
            moed.dateLabel?.let { Text(it) }
        }
    }
}

@Composable
internal fun MoedDetailScreen(
    repository: MoadimRepository,
    slug: String,
    catalog: PerekCatalog?,
    capsuleVisible: Boolean,
    masking: DivineNameMaskingOptions,
    openMoed: (String) -> Unit,
) {
    var revision by remember(slug) { mutableIntStateOf(0) }
    val state = detailState(repository, slug, catalog, revision)
    val cached by produceState<MoadimCatalogue?>(null, repository, slug, state.loading) {
        value = withContext(Dispatchers.IO) { repository.cachedCatalogue() }
    }
    val actions = DivisionReaderActions(
        previous = cached?.neighbor(slug, DivisionStep.PREVIOUS)?.let { previous -> { openMoed(previous.slug) } },
        next = cached?.neighbor(slug, DivisionStep.NEXT)?.let { next -> { openMoed(next.slug) } },
    )
    var focusedRow by remember(state.content?.rows) { mutableIntStateOf(-1) }
    MoadimPage(capsuleVisible, Modifier.automationResourceId("MoedRowsCollection").divisionReaderSwipe(actions)) {
        item {
            val moed = state.content?.moed
            Heading(moed?.name ?: "מועד על הפרק", Modifier.automationResourceId("MoedHeading"))
            moed?.dateLabel?.let { Text(it, Modifier.automationResourceId("MoedContext")) }
            moed?.summary?.let { Text(it, Modifier.automationResourceId("MoedSummary")) }
            DivisionReaderControls(moedControls, actions)
            RefreshControls(state, "לא הצלחנו לטעון את פרטי המועד") { revision++ }
            MoedReadingStatus(state)
        }
        itemsIndexed(state.content?.rows.orEmpty()) { index, row ->
            val focused = focusedRow == index
            MoedRow(row, masking, focused) { focusedRow = if (focused) -1 else index }
        }
    }
}

private val moedControls = DivisionReaderLabels(
    DivisionReaderControl("המועד הקודם", "MoedPrevUnitButton"),
    DivisionReaderControl("המועד הבא", "MoedNextUnitButton"),
)

@Composable
private fun MoedReadingStatus(state: MoadimState<MoedReading>) {
    val reading = state.content
    when {
        reading?.unavailable == true -> Text("לא ניתן לטעון את הקריאה")
        reading != null && reading.rows.none { it is MoedReadingRow.Verse } ->
            Text("אין קריאות להצגה", Modifier.automationResourceId("MoedEmptyLabel"))
        reading == null && !state.loading && !state.failed ->
            Text("המועד אינו זמין", Modifier.automationResourceId("MoedEmptyLabel"))
    }
}

@Composable
private fun MoedRow(row: MoedReadingRow, masking: DivineNameMaskingOptions, focused: Boolean, onTap: () -> Unit) {
    when (row) {
        is MoedReadingRow.Section -> Column {
            Heading(row.label, Modifier.automationResourceId("MoedSectionHeader"))
            if (row.references.isNotEmpty()) {
                Text(row.references, Modifier.automationResourceId("MoedSectionRefs"))
            }
        }
        is MoedReadingRow.Perek ->
            Heading(row.source, Modifier.automationResourceId("MoedPerekHeader"))
        is MoedReadingRow.Verse -> Column {
            val text = row.displayText(masking)
            Text(
                text,
                Modifier.fillMaxWidth().clickable(onClick = onTap).automationResourceId("PasukText")
                    .semantics { selected = focused },
                style = MaterialTheme.typography.bodyLarge,
            )
            if (focused) DivisionVerseActions(text)
        }
    }
}

@Composable
private fun MoadimPage(
    capsuleVisible: Boolean,
    modifier: Modifier = Modifier,
    listState: LazyListState = rememberLazyListState(),
    content: LazyListScope.() -> Unit,
) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        Box(
            Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)
                .padding(top = if (capsuleVisible) 56.dp else 20.dp)
                .semantics { testTagsAsResourceId = true },
            contentAlignment = Alignment.TopCenter,
        ) {
            LazyColumn(
                modifier.widthIn(max = 720.dp).fillMaxSize().padding(horizontal = 20.dp),
                state = listState,
                verticalArrangement = Arrangement.spacedBy(12.dp),
                content = content,
            )
        }
    }
}

@Composable
private fun Heading(title: String, modifier: Modifier = Modifier) {
    Text(title, modifier.semantics { heading() }, style = MaterialTheme.typography.headlineSmall)
}

@Composable
private fun RefreshControls(state: MoadimState<*>, failure: String, refresh: () -> Unit) {
    if (state.loading) CircularProgressIndicator()
    if (state.failed) Text(failure)
    TextButton(onClick = refresh, enabled = !state.loading) { Text("רענון") }
}

private data class MoedReading(val moed: Moed, val rows: List<MoedReadingRow>, val unavailable: Boolean = false)

@Composable
private fun detailState(
    repository: MoadimRepository,
    slug: String,
    catalog: PerekCatalog?,
    revision: Int,
): MoadimState<MoedReading> {
    val context = LocalContext.current.applicationContext
    val state by produceState(MoadimState<MoedReading>(loading = true), repository, slug, catalog, revision) {
        val cached = withContext(Dispatchers.IO) {
            repository.cachedCatalogue()?.find(slug)?.toReading(context, catalog)
        }
        value = MoadimState(cached, loading = true)
        value = withContext(Dispatchers.IO) {
            val fresh = repository.refreshMoed(slug)
            val reading = fresh.content?.let { if (it == cached?.moed) cached else it.toReading(context, catalog) }
            MoadimState(reading, failed = fresh.failed)
        }
    }
    return state
}

private fun Moed.toReading(context: android.content.Context, catalog: PerekCatalog?): MoedReading = try {
    MoedReading(this, loadScripture(context) { catalog?.perekSource(it) })
} catch (_: IOException) {
    MoedReading(this, emptyList(), unavailable = true)
} catch (_: SqliteAccessException) {
    MoedReading(this, emptyList(), unavailable = true)
}
