package com.tanah.daily929.dev.masora.ui

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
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
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.tanah.daily929.dev.content.BundledContentDatabase
import com.tanah.daily929.dev.content.ContentDatabaseOpenResult
import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.content.SqliteDatabase
import com.tanah.daily929.dev.masora.MasoraCatalog
import com.tanah.daily929.dev.masora.MasoraPasukRow
import com.tanah.daily929.dev.masora.MasoraUnit
import com.tanah.daily929.dev.masora.MasoraUnitLoader
import com.tanah.daily929.dev.masora.MasoraUnitText
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.reader.data.PesukimLoader
import com.tanah.daily929.dev.reader.model.PasukDisplayItems
import com.tanah.daily929.dev.reader.text.DivineNameMaskingOptions
import com.tanah.daily929.dev.reader.text.PasukDisplayInputs
import com.tanah.daily929.dev.reader.text.TaamimMode
import com.tanah.daily929.dev.reader.text.TaamimVariantsTable
import com.tanah.daily929.dev.reader.text.divineNameMaskingOptions
import com.tanah.daily929.dev.reader.ui.PasukRenderStyle
import com.tanah.daily929.dev.reader.ui.PasukTextRenderer
import com.tanah.daily929.dev.reader.ui.scriptureTaamimMode
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.theme.alHeperekTextView
import java.io.IOException
import kotlinx.serialization.SerializationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

private val TOUCH_HEIGHT = 48.dp
private const val PICKER_BUTTON_WEIGHT = 1.5f
private const val UNAVAILABLE_COPY = "מסורה על הפרק אינה זמינה"
private const val UNREADABLE_COPY = "לא ניתן להציג את נוסח הפרשה"

@Composable
internal fun MasoraReaderScreen(
    database: BundledContentDatabase?,
    preferences: AppPreferences?,
    capsuleVisible: Boolean,
) {
    val catalog by produceState<MasoraCatalog?>(null, database) {
        value = database.read { MasoraUnitLoader.load(it) } ?: MasoraCatalog()
    }
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        Box(
            modifier = Modifier.fillMaxSize()
                .automationResourceId("MasoraReaderSurface")
                .windowInsetsPadding(WindowInsets.safeDrawing)
                .padding(top = if (capsuleVisible) 64.dp else 16.dp),
            contentAlignment = Alignment.TopCenter,
        ) {
            val loaded = catalog
            when {
                loaded == null -> MasoraStatus()
                loaded.units.isEmpty() -> MasoraStatus(UNAVAILABLE_COPY)
                else -> MasoraReaderContent(loaded, database, preferences)
            }
        }
    }
}

@Composable
private fun MasoraReaderContent(
    catalog: MasoraCatalog,
    database: BundledContentDatabase?,
    preferences: AppPreferences?,
) {
    val lastLearntPerek = preferences?.lastLearntPerek
    val initialUnit = remember(catalog, lastLearntPerek) { checkNotNull(catalog.initialUnit(lastLearntPerek)) }
    var unitId by rememberSaveable { mutableIntStateOf(initialUnit.unitId) }
    var pickerVisible by rememberSaveable { mutableStateOf(false) }
    val unit = catalog.unitById[unitId] ?: initialUnit
    Column(
        modifier = Modifier.widthIn(max = 720.dp).fillMaxSize().padding(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        MasoraUnitHeader(unit)
        MasoraUnitControls(catalog, unit, { unitId = it }, { pickerVisible = true })
        val presentation = rememberMasoraPresentation(preferences)
        key(unit.unitId) {
            MasoraUnitReading(database, unit, presentation)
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
private fun MasoraUnitHeader(unit: MasoraUnit) {
    Text(
        text = unit.heading,
        style = MaterialTheme.typography.headlineSmall,
        modifier = Modifier.automationResourceId("MasoraHeading").semantics { heading() },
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
private fun MasoraUnitControls(
    catalog: MasoraCatalog,
    unit: MasoraUnit,
    onChooseUnit: (Int) -> Unit,
    onShowPicker: () -> Unit,
) {
    val previous = catalog.previousUnit(unit.unitId)
    val next = catalog.nextUnit(unit.unitId)
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        MasoraControl("הקודמת", "MasoraPrevUnitButton", Modifier.weight(1f), previous != null) {
            previous?.let { onChooseUnit(it.unitId) }
        }
        MasoraControl(
            "בחירת פרשה",
            "MasoraUnitPickerButton",
            Modifier.weight(PICKER_BUTTON_WEIGHT),
            onClick = onShowPicker,
        )
        MasoraControl("הבאה", "MasoraNextUnitButton", Modifier.weight(1f), next != null) {
            next?.let { onChooseUnit(it.unitId) }
        }
    }
}

@Composable
private fun MasoraControl(
    label: String,
    automationId: String,
    modifier: Modifier,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.heightIn(min = TOUCH_HEIGHT).automationResourceId(automationId),
        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp),
    ) {
        Text(label, textAlign = TextAlign.Center)
    }
}

@Composable
private fun MasoraUnitReading(
    database: BundledContentDatabase?,
    unit: MasoraUnit,
    presentation: MasoraPresentation,
) {
    val rows by produceState<List<MasoraPasukRow>?>(null, database, unit) {
        value = database.read { db -> MasoraUnitText.buildRows(unit) { PesukimLoader.load(db, it) } }.orEmpty()
    }
    val loaded = rows
    when {
        loaded == null -> MasoraStatus()
        loaded.isEmpty() -> MasoraStatus(UNREADABLE_COPY)
        else -> LazyColumn(
            modifier = Modifier.fillMaxSize(),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            items(loaded) { row -> MasoraPasukText(row, presentation) }
        }
    }
}

@Composable
private fun MasoraPasukText(row: MasoraPasukRow, presentation: MasoraPresentation) {
    AndroidView(
        modifier = Modifier.fillMaxWidth(),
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
)

@Composable
private fun rememberMasoraPresentation(preferences: AppPreferences?): MasoraPresentation {
    val context = LocalContext.current
    val mode = preferences.scriptureTaamimMode()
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
