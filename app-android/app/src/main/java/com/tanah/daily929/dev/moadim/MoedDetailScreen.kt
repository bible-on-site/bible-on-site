package com.tanah.daily929.dev.moadim

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.articles.ui.ArticleListActions
import com.tanah.daily929.dev.articles.ui.ArticleLoadFailure
import com.tanah.daily929.dev.articles.ui.ArticleRow
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.ReaderAuthor
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.model.PasukDisplayItems
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.recitation.AndroidRecitationEnvironment
import com.tanah.daily929.dev.recitation.DivisionPerekSlice
import com.tanah.daily929.dev.recitation.DivisionRecitationPlanner
import com.tanah.daily929.dev.recitation.DivisionRecitationSegment
import com.tanah.daily929.dev.recitation.RecitationState
import com.tanah.daily929.dev.shell.DivisionPlaybackButton
import com.tanah.daily929.dev.shell.DivisionPlaybackButtonState
import com.tanah.daily929.dev.shell.DivisionRecitationController
import com.tanah.daily929.dev.shell.DivisionRecitationFailureDialog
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

internal data class MoedReadingDisplay(
    val catalog: PerekCatalog?,
    val masking: DivineNameMaskingOptions,
    val recitationEnvironment: AndroidRecitationEnvironment? = null,
    val preferences: AppPreferences? = null,
    val preferenceVersion: Int = 0,
)

/** Starter-backed article data and navigation actions for the moed-scoped article mode. */
internal data class MoedArticlesDisplay(
    val snapshot: GetStarterOperation.StarterSnapshot?,
    val loading: Boolean,
    val actions: ArticleListActions,
)

/** Detail identity, repository access and adjacent-unit navigation of one moed screen. */
internal class MoedDetailContext(
    val repository: MoadimRepository,
    val slug: String,
    val openMoed: (String) -> Unit,
)

/** Current visibility and visibility changes of the moed-scoped article mode. */
internal class MoedArticleMode(
    val display: MoedArticlesDisplay?,
    val open: Boolean,
    val onOpenChange: (Boolean) -> Unit,
)

/** Article-mode facts needed by the detail header. */
private class MoedArticleHeader(
    val visible: Boolean,
    val linkedCount: Int,
    val open: Boolean,
    val onOpenChange: (Boolean) -> Unit,
)

/** Controller, availability and planned segments of the moed's unit and section playback. */
private class MoedPlaybackState(
    val controller: DivisionRecitationController?,
    val available: Boolean,
    val engineState: RecitationState?,
    val unitKey: String?,
    val unitSegments: List<DivisionRecitationSegment>,
    val sectionSegments: Map<Int, List<DivisionRecitationSegment>>,
) {
    fun active(key: String): Boolean = controller?.active(key) == true

    fun model(key: String?, segments: List<DivisionRecitationSegment>): MoedPlaybackModel? =
        key?.let { modelForKey(it, segments) }

    private fun modelForKey(key: String, segments: List<DivisionRecitationSegment>): MoedPlaybackModel? {
        val active = active(key)
        return when {
            !available -> null
            !active && segments.isEmpty() -> null
            else -> MoedPlaybackModel(
                active = active,
                playing = active && engineState == RecitationState.PLAYING,
                loading = active && engineState == RecitationState.LOADING,
                enabled = segments.isNotEmpty() || active,
            ) {
                controller?.playQueue(
                    key = key,
                    continuous = true,
                    requests = segments.map { it.request(key) },
                )
            }
        }
    }
}

@Composable
private fun rememberMoedPlayback(
    slug: String,
    reading: MoedReading?,
    display: MoedReadingDisplay,
): MoedPlaybackState {
    val environment = display.recitationEnvironment
    val preferences = display.preferences
    val controller = remember(slug, environment, preferences) {
        if (environment != null && preferences != null) {
            DivisionRecitationController(environment, preferences)
        } else {
            null
        }
    }
    DisposableEffect(controller) {
        onDispose { controller?.release() }
    }
    LaunchedEffect(controller, display.preferenceVersion) {
        controller?.preferenceChanged()
    }
    val verificationRevision = controller?.verificationRevision ?: 0
    val unitSegments = remember(reading, verificationRevision, display.preferenceVersion, environment, preferences) {
        reading?.let {
            playbackSegments(MoedRecitation.playbackSlices(it.moed), it, environment, preferences)
        }.orEmpty()
    }
    val sectionSegments = remember(reading, verificationRevision, display.preferenceVersion, environment, preferences) {
        reading?.moed?.sections.orEmpty().associate { section ->
            section.id to playbackSegments(MoedRecitation.playbackSlices(section), reading, environment, preferences)
        }
    }
    return MoedPlaybackState(
        controller = controller,
        available = preferences?.qriynotEnabled == true && environment?.library?.available == true,
        engineState = controller?.engineState,
        unitKey = reading?.moed?.let(MoedRecitation::playbackKey),
        unitSegments = unitSegments,
        sectionSegments = sectionSegments,
    )
}

@Composable
internal fun MoedDetailScreen(
    context: MoedDetailContext,
    capsuleVisible: Boolean,
    display: MoedReadingDisplay,
    articleMode: MoedArticleMode,
) {
    var revision by remember(context.slug) { mutableIntStateOf(0) }
    val state = analyticsDetailState(context.repository, context.slug, display.catalog, revision, articleMode.open)
    val cached by produceState<MoadimCatalogue?>(null, context.repository, context.slug, state.loading) {
        value = withContext(Dispatchers.IO) { context.repository.cachedCatalogue() }
    }
    val actions = DivisionReaderActions(
        previous = cached?.neighbor(context.slug, DivisionStep.PREVIOUS)?.let { previous ->
            { context.openMoed(previous.slug) }
        },
        next = cached?.neighbor(context.slug, DivisionStep.NEXT)?.let { next ->
            { context.openMoed(next.slug) }
        },
    )
    var focusedRow by remember(state.content?.rows) { mutableIntStateOf(-1) }
    val reading = state.content
    val playback = rememberMoedPlayback(context.slug, reading, display)
    val linkedArticles = remember(reading?.moed, articleMode.display?.snapshot) {
        resolveMoedArticles(reading?.moed, articleMode.display?.snapshot)
    }
    val articleAuthors = remember(articleMode.display?.snapshot) {
        articleMode.display?.snapshot?.authors.orEmpty().associateBy { it.id }
    }
    val listState = rememberLazyListState()
    LaunchedEffect(articleMode.open, reading?.moed?.id) { listState.scrollToItem(0) }
    MoadimPage(
        capsuleVisible,
        Modifier.automationResourceId("MoedRowsCollection").divisionReaderSwipe(actions),
        listState = listState,
    ) {
        item {
            MoedDetailHeader(
                state = state,
                actions = actions,
                playback = playback.model(playback.unitKey, playback.unitSegments),
                articleHeader = MoedArticleHeader(
                    visible = articleMode.display != null,
                    linkedCount = linkedArticles.size,
                    open = articleMode.open,
                    onOpenChange = articleMode.onOpenChange,
                ),
                refresh = { revision++ },
            )
        }
        if (articleMode.open) {
            moedArticleItems(articleMode.display, linkedArticles, articleAuthors)
        } else {
            moedReadingItems(
                reading = reading,
                playback = playback,
                display = display,
                focusedRow = focusedRow,
                onFocusedRowChange = { focusedRow = it },
            )
        }
    }
    playback.controller?.failure?.let { failure ->
        DivisionRecitationFailureDialog(failure) { playback.controller.clearFailure() }
    }
}

@Composable
private fun MoedDetailHeader(
    state: MoadimState<MoedReading>,
    actions: DivisionReaderActions,
    playback: MoedPlaybackModel?,
    articleHeader: MoedArticleHeader,
    refresh: () -> Unit,
) {
    val moed = state.content?.moed
    Heading(moed?.name ?: "מועד על הפרק", Modifier.automationResourceId("MoedHeading"))
    moed?.dateLabel?.let { Text(it, Modifier.automationResourceId("MoedContext")) }
    moed?.summary?.let { Text(it, Modifier.automationResourceId("MoedSummary")) }
    Row(verticalAlignment = Alignment.CenterVertically) {
        if (playback != null) {
            DivisionPlaybackButton(
                automationId = "MoedPlayUnitButton",
                state = DivisionPlaybackButtonState(
                    playback.active,
                    playback.playing,
                    playback.loading,
                    playback.enabled,
                ),
                onClick = playback.play,
            )
        }
        if (articleHeader.visible) {
            val label = if (articleHeader.linkedCount > 0) {
                "מאמרים (${articleHeader.linkedCount})"
            } else {
                "מאמרים"
            }
            TextButton(
                onClick = { articleHeader.onOpenChange(!articleHeader.open) },
                modifier = Modifier.automationResourceId("MoedArticlesButton"),
            ) { Text(label) }
        }
    }
    DivisionReaderControls(moedControls, actions)
    RefreshControls(state, "לא הצלחנו לטעון את פרטי המועד", refresh = refresh)
    if (!articleHeader.open) MoedReadingStatus(state)
}

private fun LazyListScope.moedReadingItems(
    reading: MoedReading?,
    playback: MoedPlaybackState,
    display: MoedReadingDisplay,
    focusedRow: Int,
    onFocusedRowChange: (Int) -> Unit,
) {
    itemsIndexed(reading?.rows.orEmpty()) { index, row ->
        val focused = focusedRow == index
        val sectionPlayback = (row as? MoedReadingRow.Section)?.let { section ->
            val key = reading?.moed?.let { MoedRecitation.sectionPlaybackKey(it, section.sectionId) }
            playback.model(key, playback.sectionSegments[section.sectionId].orEmpty())
        }
        MoedRow(row, display, focused, sectionPlayback) {
            onFocusedRowChange(if (focused) -1 else index)
        }
    }
}

private class MoedPlaybackModel(
    val active: Boolean,
    val playing: Boolean,
    val loading: Boolean,
    val enabled: Boolean,
    val play: () -> Unit,
)

private fun playbackSegments(
    slices: List<DivisionPerekSlice>,
    reading: MoedReading?,
    environment: AndroidRecitationEnvironment?,
    preferences: AppPreferences?,
): List<DivisionRecitationSegment> {
    if (reading == null || environment == null || preferences?.qriynotEnabled != true) return emptyList()
    return DivisionRecitationPlanner.plan(
        slices = slices,
        pasukimFor = { reading.pasukim[it].orEmpty() },
        trackFor = environment.library::track,
        isInstalled = environment.library::isInstalled,
        versePause = preferences.recitationVersePauseMs >= 0,
    )
}

private fun LazyListScope.moedArticleItems(
    display: MoedArticlesDisplay?,
    linkedArticles: List<GetStarterOperation.StarterArticle>,
    authors: Map<Int, ReaderAuthor>,
) {
    when {
        display == null -> item { Text("מאמרים אינם זמינים") }
        display.snapshot == null && display.loading -> item { CircularProgressIndicator() }
        display.snapshot == null -> item {
            ArticleLoadFailure("לא ניתן לטעון את המאמרים", display.actions.retry)
        }
        linkedArticles.isEmpty() -> item {
            Text("אין מאמרים למועד זה", Modifier.automationResourceId("MoedArticlesEmptyLabel"))
        }
        else -> items(linkedArticles, key = { it.id }) { article ->
            ArticleRow(article, authors[article.authorId], display.actions)
        }
    }
}

private val moedControls = DivisionReaderLabels(
    DivisionReaderControl("המועד הקודם", "MoedPrevUnitButton"),
    DivisionReaderControl("המועד הבא", "MoedNextUnitButton"),
)

private const val MOED_LINE_HEIGHT_MULTIPLIER = 1.4f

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
private fun MoedRow(
    row: MoedReadingRow,
    display: MoedReadingDisplay,
    focused: Boolean,
    playback: MoedPlaybackModel?,
    onTap: () -> Unit,
) {
    when (row) {
        is MoedReadingRow.Section -> Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Heading(row.label, Modifier.automationResourceId("MoedSectionHeader"))
                if (row.references.isNotEmpty()) {
                    Text(row.references, Modifier.automationResourceId("MoedSectionRefs"))
                }
            }
            if (playback != null) {
                DivisionPlaybackButton(
                    automationId = "MoedPlaySection${row.sectionId}Button",
                    state = DivisionPlaybackButtonState(
                        playback.active,
                        playback.playing,
                        playback.loading,
                        playback.enabled,
                    ),
                    onClick = playback.play,
                )
            }
        }
        is MoedReadingRow.Perek ->
            Heading(row.source, Modifier.automationResourceId("MoedPerekHeader"))
        is MoedReadingRow.Verse -> Column {
            val text = remember(row.pasuk, display.masking) { row.displayText(display.masking) }
            val fontSp = PasukDisplayItems.PASUK_FONT_SIZE_BASE *
                (display.preferences?.pasukFontFactor ?: 1.0).toFloat()
            Text(
                text,
                Modifier.fillMaxWidth().clickable(onClick = onTap).automationResourceId("PasukText")
                    .semantics { selected = focused },
                style = MaterialTheme.typography.bodyLarge.copy(
                    fontSize = fontSp.sp,
                    lineHeight = (fontSp * MOED_LINE_HEIGHT_MULTIPLIER).sp,
                ),
            )
            if (focused) DivisionVerseActions(text.text)
        }
    }
}


private data class MoedReading(
    val moed: Moed,
    val rows: List<MoedReadingRow>,
    val pasukim: Map<Int, List<Pasuk>>,
    val unavailable: Boolean = false,
)

@Composable
private fun analyticsDetailState(
    repository: MoadimRepository,
    slug: String,
    catalog: PerekCatalog?,
    revision: Int,
    articlesOpen: Boolean,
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
    MoedDetailAnalytics(slug, state.content?.moed, state.loading, state.failed, articlesOpen)
    return state
}

private fun Moed.toReading(context: android.content.Context, catalog: PerekCatalog?): MoedReading = try {
    val scripture = loadScripture(context) { catalog?.perekSource(it) }
    MoedReading(this, scripture.rows, scripture.pasukim)
} catch (_: IOException) {
    MoedReading(this, emptyList(), emptyMap(), unavailable = true)
} catch (_: SqliteAccessException) {
    MoedReading(this, emptyList(), emptyMap(), unavailable = true)
}
