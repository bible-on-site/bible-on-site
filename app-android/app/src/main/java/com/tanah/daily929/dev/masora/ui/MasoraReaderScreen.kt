package com.tanah.daily929.dev.masora.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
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
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.tanah.daily929.dev.analytics.AnalyticsScreens
import com.tanah.daily929.dev.analytics.AnalyticsVisit
import com.tanah.daily929.dev.content.BundledContentDatabase
import com.tanah.daily929.dev.content.ContentDatabaseOpenResult
import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.content.SqliteDatabase
import com.tanah.daily929.dev.masora.MasoraCatalog
import com.tanah.daily929.dev.masora.MasoraCommentary
import com.tanah.daily929.dev.masora.MasoraPasukRow
import com.tanah.daily929.dev.masora.MasoraRecitation
import com.tanah.daily929.dev.masora.MasoraUnit
import com.tanah.daily929.dev.masora.MasoraUnitLoader
import com.tanah.daily929.dev.masora.MasoraUnitPayload
import com.tanah.daily929.dev.masora.MasoraUnitText
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.data.PesukimLoader
import com.tanah.daily929.dev.reader.model.PasukDisplayItems
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.PasukDisplaySpans
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.reader.text.TaamimVariantsTable
import com.tanah.daily929.dev.reader.text.divineNameMaskingOptions
import com.tanah.daily929.dev.reader.ui.PasukRenderStyle
import com.tanah.daily929.dev.reader.ui.PasukTextRenderer
import com.tanah.daily929.dev.reader.ui.scriptureTaamimMode
import com.tanah.daily929.dev.recitation.AndroidRecitationEnvironment
import com.tanah.daily929.dev.recitation.DivisionRecitationPlanner
import com.tanah.daily929.dev.shell.DivisionRecitationFailureDialog
import com.tanah.daily929.dev.shell.DivisionReaderActions
import com.tanah.daily929.dev.shell.DivisionReaderControl
import com.tanah.daily929.dev.shell.DivisionReaderControls
import com.tanah.daily929.dev.shell.DivisionReaderLabels
import com.tanah.daily929.dev.shell.DivisionReaderTouchHeight
import com.tanah.daily929.dev.shell.DivisionVerseActions
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.divisionReaderSwipe
import com.tanah.daily929.dev.shell.theme.alHeperekTextView
import java.io.IOException
import kotlinx.serialization.SerializationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private val masoraControls = DivisionReaderLabels(
    DivisionReaderControl("הקודמת", "MasoraPrevUnitButton"),
    DivisionReaderControl("הבאה", "MasoraNextUnitButton"),
)
private val masoraPicker = DivisionReaderControl("בחירת פרשה", "MasoraUnitPickerButton")

/** Live preferences, playback environment and commentary actions shared by the Masora reader. */
internal class MasoraReaderDependencies(
    val preferences: AppPreferences?,
    val recitationEnvironment: AndroidRecitationEnvironment?,
    val preferenceVersion: Int,
    val commentary: MasoraCommentary,
    val onLink: (String) -> Unit,
)

private const val UNAVAILABLE_COPY = "מסורה על הפרק אינה זמינה"
private const val UNREADABLE_COPY = "לא ניתן להציג את נוסח הפרשה"

@Composable
internal fun MasoraReaderScreen(
    database: BundledContentDatabase?,
    dependencies: MasoraReaderDependencies,
    capsuleVisible: Boolean,
) {
    val catalog by produceState<MasoraCatalog?>(null, database) {
        value = database.read { MasoraUnitLoader.load(it) } ?: MasoraCatalog()
    }
    val emptyCatalogVisit = remember { AnalyticsVisit<Int>() }
    DisposableEffect(emptyCatalogVisit) {
        emptyCatalogVisit.begin()
        onDispose { emptyCatalogVisit.end() }
    }
    val loadedCatalog = catalog
    LaunchedEffect(emptyCatalogVisit, loadedCatalog) {
        if (loadedCatalog?.units?.isEmpty() == true) {
            emptyCatalogVisit.report(0) { AnalyticsScreens.forPage("MasoraPage") }
        }
    }
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        Box(
            modifier = Modifier.fillMaxSize()
                .automationResourceId("MasoraReaderSurface")
                .windowInsetsPadding(WindowInsets.safeDrawing)
                .padding(top = if (capsuleVisible) 72.dp else 16.dp),
            contentAlignment = Alignment.TopCenter,
        ) {
            val loaded = catalog
            when {
                loaded == null -> MasoraStatus()
                loaded.units.isEmpty() -> MasoraStatus(UNAVAILABLE_COPY)
                else -> MasoraReaderContent(loaded, database, dependencies)
            }
        }
    }
}

@Composable
private fun MasoraReaderContent(
    catalog: MasoraCatalog,
    database: BundledContentDatabase?,
    dependencies: MasoraReaderDependencies,
) {
    val lastLearntPerek = dependencies.preferences?.lastLearntPerek
    val initialUnit = remember(catalog, lastLearntPerek) { checkNotNull(catalog.initialUnit(lastLearntPerek)) }
    var unitId by rememberSaveable { mutableIntStateOf(initialUnit.unitId) }
    var pickerVisible by rememberSaveable { mutableStateOf(false) }
    val unit = catalog.unitById[unitId] ?: initialUnit
    val analyticsVisit = remember { AnalyticsVisit<Int>() }
    DisposableEffect(analyticsVisit) {
        analyticsVisit.begin()
        onDispose { analyticsVisit.end() }
    }
    LaunchedEffect(analyticsVisit, unit.unitId) {
        analyticsVisit.report(unit.unitId) {
            AnalyticsScreens.forMasora(unit.unitId, unit.heading)
        }
    }
    val actions = DivisionReaderActions(
        previous = catalog.previousUnit(unit.unitId)?.let { previous -> { unitId = previous.unitId } },
        next = catalog.nextUnit(unit.unitId)?.let { next -> { unitId = next.unitId } },
    )
    val showPicker = { pickerVisible = true }
    Column(
        modifier = Modifier.widthIn(max = 720.dp).fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        MasoraUnitHeader(unit, showPicker)
        DivisionReaderControls(masoraControls, actions, masoraPicker, showPicker)
        val presentation = rememberMasoraPresentation(dependencies.preferences, dependencies.preferenceVersion)
        key(unit.unitId) {
            MasoraUnitReading(
                unit,
                presentation,
                database,
                dependencies,
                Modifier.divisionReaderSwipe(actions),
            )
        }
    }
    if (pickerVisible) {
        MasoraUnitPickerDialog(catalog, onDismiss = { pickerVisible = false }) {
            unitId = it
            pickerVisible = false
        }
    }
}

@Composable
private fun MasoraUnitHeader(unit: MasoraUnit, onShowPicker: () -> Unit) {
    Text(
        text = unit.heading,
        style = MaterialTheme.typography.headlineSmall,
        modifier = Modifier.fillMaxWidth().heightIn(min = DivisionReaderTouchHeight)
            .clickable(role = Role.Button, onClick = onShowPicker)
            .automationResourceId("MasoraHeading").semantics { heading() }.wrapContentHeight(),
    )
    if (unit.closingBreakLabel.isNotEmpty()) {
        Surface(shape = MaterialTheme.shapes.small, color = MaterialTheme.colorScheme.secondaryContainer) {
            Text(
                text = unit.closingBreakLabel,
                style = MaterialTheme.typography.labelMedium,
                modifier = Modifier.automationResourceId("MasoraClosingBreak")
                    .padding(horizontal = 12.dp, vertical = 6.dp),
            )
        }
    }
}

@Composable
private fun MasoraUnitReading(
    unit: MasoraUnit,
    presentation: MasoraPresentation,
    database: BundledContentDatabase?,
    dependencies: MasoraReaderDependencies,
    modifier: Modifier,
) {
    val preferences = dependencies.preferences
    val recitationEnvironment = dependencies.recitationEnvironment
    val preferenceVersion = dependencies.preferenceVersion
    val assets = LocalContext.current.assets
    val reading by produceState<MasoraUnitPayload?>(null, database, unit) {
        value = database.read { db ->
            MasoraUnitText.buildPayload(unit) { PesukimLoader.load(db, it, assets) }
        } ?: MasoraUnitPayload(emptyList(), emptyMap())
    }
    val playbackKey = MasoraRecitation.playbackKey(unit)
    val playbackController = rememberMasoraPlaybackController(unit.unitId, recitationEnvironment, preferences)
    LaunchedEffect(playbackController, preferenceVersion) {
        playbackController?.preferenceChanged()
    }
    val playbackRevision = playbackController?.verificationRevision ?: 0
    val playbackSegments = remember(reading, playbackRevision, preferenceVersion, recitationEnvironment, preferences) {
        if (recitationEnvironment == null || preferences?.qriynotEnabled != true) {
            emptyList()
        } else {
            DivisionRecitationPlanner.plan(
                slices = MasoraRecitation.playbackSlices(unit),
                pasukimFor = { reading?.pasukim[it].orEmpty() },
                trackFor = recitationEnvironment.library::track,
                isInstalled = recitationEnvironment.library::isInstalled,
                versePause = preferences.recitationVersePauseMs >= 0,
            )
        }
    }
    val loaded = reading?.rows
    var commentaryRow by remember { mutableStateOf<MasoraPasukRow?>(null) }
    Column(modifier = modifier.fillMaxSize()) {
        MasoraPlaybackControl(
            controller = playbackController,
            key = playbackKey,
            segments = playbackSegments,
            preferences = preferences,
            environment = recitationEnvironment,
        )
        Box(Modifier.fillMaxWidth().weight(1f)) {
            when {
                loaded == null -> MasoraStatus()
                loaded.isEmpty() -> MasoraStatus(UNREADABLE_COPY)
                else -> MasoraRows(loaded, presentation) { commentaryRow = it }
            }
        }
    }
    playbackController?.failure?.let { failure ->
        DivisionRecitationFailureDialog(failure, playbackController::clearFailure)
    }
    commentaryRow?.let { row ->
        MasoraCommentaryDialog(row, dependencies.commentary, presentation.perushFontFactor, dependencies.onLink) {
            commentaryRow = null
        }
    }
}

@Composable
private fun MasoraRows(
    rows: List<MasoraPasukRow>,
    presentation: MasoraPresentation,
    onCommentary: (MasoraPasukRow) -> Unit,
) {
    var focusedRow by remember(rows) { mutableIntStateOf(-1) }
    LazyColumn(
        modifier = Modifier.fillMaxSize().automationResourceId("MasoraRowsList"),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        itemsIndexed(rows) { index, row ->
            val focused = focusedRow == index
            Column {
                MasoraPasukText(row, presentation, focused) {
                    focusedRow = if (focused) -1 else index
                }
                if (focused) {
                    val text = PasukDisplaySpans.build(row.pasuk, presentation.inputs)
                        .joinToString("") { it.text }
                    Row {
                        DivisionVerseActions(text)
                        TextButton(onClick = { onCommentary(row) }) {
                            Text("פירושים")
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun MasoraPasukText(
    row: MasoraPasukRow,
    presentation: MasoraPresentation,
    focused: Boolean,
    onTap: () -> Unit,
) {
    AndroidView(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onTap).semantics { selected = focused },
        factory = { alHeperekTextView(it) },
        update = { view ->
            val style = presentation.style
            PasukTextRenderer.applyScriptureTypography(
                view, style.fontSizeSp, presentation.letterSpacing, style.bodyInk,
            )
            view.text = PasukTextRenderer.render(view.context, row.pasuk, presentation.inputs, style)
        },
    )
}

@Composable
private fun MasoraStatus(message: String? = null) {
    Box(Modifier.fillMaxSize().padding(16.dp), contentAlignment = Alignment.Center) {
        if (message == null) {
            CircularProgressIndicator()
        } else {
            Text(message, textAlign = TextAlign.Center)
        }
    }
}

private class MasoraPresentation(
    val inputs: PasukDisplayInputs,
    val style: PasukRenderStyle,
    val letterSpacing: Double,
    val perushFontFactor: Double,
)

@Composable
private fun rememberMasoraPresentation(preferences: AppPreferences?, preferenceVersion: Int): MasoraPresentation {
    val context = LocalContext.current
    val mode = remember(preferences, preferenceVersion) { preferences.scriptureTaamimMode() }
    val table by produceState<TaamimVariantsTable?>(null, context, mode) {
        value = if (mode == TaamimMode.MESHULAV) null else withContext(Dispatchers.IO) {
            try {
                context.assets.open(TaamimVariantsTable.ASSET_NAME).use { TaamimVariantsTable.load(it) }
            } catch (_: IOException) {
                null
            } catch (_: SerializationException) {
                null
            }
        }
    }
    val fontSize = PasukDisplayItems.PASUK_FONT_SIZE_BASE * (preferences?.pasukFontFactor ?: 1.0).toFloat()
    val masking = preferences?.divineNameMaskingOptions() ?: DivineNameMaskingOptions.DISABLED
    return MasoraPresentation(
        PasukDisplayInputs(masking, table, mode),
        PasukRenderStyle(
            fontSizeSp = fontSize,
            markerSizeSp = fontSize,
            showMarker = false,
            selected = false,
            palette = PasukRenderStyle.Palette(
                dark = isSystemInDarkTheme(),
                bodyInk = MaterialTheme.colorScheme.onBackground.toArgb(),
            ),
        ),
        letterSpacing = preferences?.readingLetterSpacing ?: AppPreferences.READING_LETTER_SPACING_DEFAULT,
        perushFontFactor = preferences?.perushFontFactor ?: 1.0,
    )
}

private suspend fun <T> BundledContentDatabase?.read(block: (SqliteDatabase) -> T): T? =
    withContext(Dispatchers.IO) {
        when (val opened = this@read?.open()) {
            is ContentDatabaseOpenResult.Ready -> try {
                opened.database.use(block)
            } catch (_: SqliteAccessException) {
                null
            }
            else -> null
        }
    }
