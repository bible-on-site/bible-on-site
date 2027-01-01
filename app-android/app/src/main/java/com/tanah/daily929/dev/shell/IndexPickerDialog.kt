package com.tanah.daily929.dev.shell

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.BottomSheetDefaults
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.DialogProperties
import com.tanah.daily929.dev.catalog.CatalogPerek
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.shell.theme.MauiGray900

private const val FIRST_SEFER_ID = 1
private const val LAST_TORAH_SEFER_ID = 5
private const val LAST_NEVIIM_SEFER_ID = 24
private const val LAST_SEFER_ID = 35
private const val PICKER_TITLE = "בחירת פרק"
private const val CANCEL_COPY = "בטל"
private const val CONFIRM_COPY = "בחר"

/** Sefer-group ranges of the Tanah canon — identical to the reference static data. */
internal enum class SeferGroup(
    /** Hebrew group header. */
    val title: String,

    /** First sefer id of the group, inclusive. */
    val fromSefer: Int,

    /** Last sefer id of the group, inclusive. */
    val toSefer: Int,
) {
    /** תורה — sefarim 1-5. */
    TORAH("תורה", FIRST_SEFER_ID, LAST_TORAH_SEFER_ID),

    /** נביאים — sefarim 6-24. */
    NEVIIM("נביאים", LAST_TORAH_SEFER_ID + 1, LAST_NEVIIM_SEFER_ID),

    /** כתובים — sefarim 25-35. */
    KETUVIM("כתובים", LAST_NEVIIM_SEFER_ID + 1, LAST_SEFER_ID),
}

/**
 * The cascading 929 index picker as an adaptive Material 3 transient surface.
 * Compact windows use a predictive-back-aware modal bottom sheet; medium and
 * expanded windows use a centered dialog. Both presentations carry the same
 * UiAutomator resource-id contract and page-owned dismissal semantics.
 */
@Composable
internal fun IndexPickerDialog(
    catalog: PerekCatalog,
    currentPerekId: Int? = null,
    onDismiss: () -> Unit,
    onPerekChosen: (Int) -> Unit,
) {
    val initialSelection = remember { initialIndexPickerSelection(catalog, currentPerekId) }
    var selectedGroup by remember { mutableStateOf(initialSelection.selectedGroup) }
    var selectedSeferKey by remember { mutableStateOf(initialSelection.selectedSeferKey) }
    var selectedPerekId by remember { mutableStateOf(initialSelection.selectedPerekId) }
    var visiblePerakim by remember { mutableStateOf(initialSelection.visiblePerakim) }
    val sefarim = remember(catalog, selectedGroup) {
        selectedGroup?.let { sefarimFor(catalog, it) }.orEmpty()
    }
    val selection = IndexPickerSelection(
        selectedGroup = selectedGroup,
        selectedSeferKey = selectedSeferKey,
        visiblePerakim = visiblePerakim,
        selectedPerekId = selectedPerekId,
    )
    val callbacks = IndexPickerCallbacks(
        onGroupSelected = { group ->
            val cascade = pickerSelectionForGroup(catalog, group)
            selectedGroup = cascade.selectedGroup
            selectedSeferKey = cascade.selectedSeferKey
            selectedPerekId = cascade.selectedPerekId
            visiblePerakim = cascade.visiblePerakim
        },
        onSeferSelected = { key, perakim ->
            selectedSeferKey = key
            selectedPerekId = perakim.firstOrNull()?.perekId
            visiblePerakim = perakim
        },
        onPerekSelected = { selectedPerekId = it },
        onDismiss = onDismiss,
        onPerekChosen = onPerekChosen,
    )
    val containerSize = LocalWindowInfo.current.containerSize
    val widthDp = with(LocalDensity.current) { containerSize.width.toDp().value }
    val heightDp = with(LocalDensity.current) { containerSize.height.toDp().value }
    val hingeWindow = indexPickerHingeWindow()
    val useBottomSheet = hingeWindow == null && ShellMotion.useBottomSheet(widthDp)
    val fullHeight = ShellMotion.useFullHeightPicker(hingeWindow?.heightDp ?: heightDp)
    if (useBottomSheet) {
        IndexPickerBottomSheet(selection, sefarim, callbacks, fullHeight)
    } else {
        IndexPickerCenteredDialog(selection, sefarim, callbacks, fullHeight, hingeWindow)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun IndexPickerBottomSheet(
    selection: IndexPickerSelection,
    sefarim: List<List<CatalogPerek>>,
    callbacks: IndexPickerCallbacks,
    fullHeight: Boolean,
) {
    ModalBottomSheet(
        onDismissRequest = callbacks.onDismiss,
        sheetState = rememberBottomSheetState(
            initialValue = SheetValue.Hidden,
            enabledValues = setOf(SheetValue.Hidden, SheetValue.Expanded),
        ),
        dragHandle = if (fullHeight) null else ({ BottomSheetDefaults.DragHandle() }),
        // Nested list flings otherwise reach the sheet as accidental dismiss gestures.
        sheetGesturesEnabled = false,
        containerColor = MaterialTheme.colorScheme.surface,
        tonalElevation = 3.dp,
    ) {
        DismissDialogOnEscape(callbacks.onDismiss)
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .fillMaxHeight(if (fullHeight) FULL_HEIGHT_RATIO else SHEET_HEIGHT_RATIO)
                .indexPickerRootSemantics(),
        ) {
            IndexPickerBody(
                selection = selection,
                sefarim = sefarim,
                callbacks = callbacks,
                compactHeight = fullHeight,
                modifier = Modifier.fillMaxSize(),
            )
        }
    }
}

@Composable
private fun IndexPickerCenteredDialog(
    selection: IndexPickerSelection,
    sefarim: List<List<CatalogPerek>>,
    callbacks: IndexPickerCallbacks,
    fullHeight: Boolean,
    hingeWindow: ShellWindowMetrics?,
) {
    HingeClearDialog(
        onDismissRequest = callbacks.onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        val containerSize = LocalWindowInfo.current.containerSize
        val widthDp = hingeWindow?.widthDp ?: with(LocalDensity.current) { containerSize.width.toDp().value }
        val heightDp = hingeWindow?.heightDp ?: with(LocalDensity.current) { containerSize.height.toDp().value }
        val dark = isSystemInDarkTheme()
        val palette = indexPickerPalette(dark)
        Surface(
            modifier = Modifier
                .width(ShellMotion.pickerDialogWidthDp(widthDp).dp)
                .height(ShellMotion.pickerDialogHeightDp(heightDp).dp)
                .indexPickerRootSemantics(),
            shape = RoundedCornerShape(12.dp),
            color = if (dark) MauiGray900 else Color.White,
            border = BorderStroke(1.dp, palette.border),
            tonalElevation = 6.dp,
        ) {
            IndexPickerBody(
                selection = selection,
                sefarim = sefarim,
                callbacks = callbacks,
                compactHeight = fullHeight,
                modifier = Modifier
                    .fillMaxWidth()
                    .then(
                        if (fullHeight && hingeWindow == null) {
                            Modifier.windowInsetsPadding(WindowInsets.safeDrawing)
                        } else {
                            Modifier
                        },
                    ),
            )
        }
    }
}

@Composable
private fun indexPickerHingeWindow(): ShellWindowMetrics? {
    val window = LocalShellWindowMetrics.current?.takeIf { it.hasObstructingHinge } ?: return null
    return ReaderAdaptivePlanner.windowInsideHinge(insetAdjustedWindowMetrics(window))
}

/** Applies the two migration-critical popup root ids inside each modal window. */
private fun Modifier.indexPickerRootSemantics(): Modifier =
    testTag(ShellAutomation.resourceId("HomeIndexPicker"))
        .semantics {
            testTagsAsResourceId = true
            paneTitle = PICKER_TITLE
        }

@Composable
private fun IndexPickerBody(
    selection: IndexPickerSelection,
    sefarim: List<List<CatalogPerek>>,
    callbacks: IndexPickerCallbacks,
    compactHeight: Boolean,
    modifier: Modifier = Modifier,
) {
    val initialFocus = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        initialFocus.requestFocus()
    }
    Column(
        modifier = modifier
            .testTag(ShellAutomation.resourceId("PerekPickerPopup"))
            .semantics { isTraversalGroup = true },
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .background(indexPickerPalette(isSystemInDarkTheme()).brand)
                .padding(horizontal = 16.dp, vertical = 12.dp),
        ) {
            Text(
                text = PICKER_TITLE,
                modifier = Modifier
                    .fillMaxWidth()
                    .semantics { heading() },
                color = Color.White,
                fontWeight = FontWeight.Bold,
                style = MaterialTheme.typography.titleLarge,
                fontSize = 18.sp,
                textAlign = TextAlign.Center,
            )
        }
        Column(
            modifier = Modifier
                .weight(1f)
                .padding(start = 8.dp, end = 8.dp, top = if (compactHeight) 4.dp else 8.dp, bottom = 8.dp),
        ) {
            IndexPickerHeaderRow(compactHeight)
            IndexPickerColumns(
                selection = selection,
                sefarim = sefarim,
                callbacks = callbacks,
                initialFocus = initialFocus,
                modifier = Modifier
                    .weight(1f)
                    .padding(top = 4.dp),
            )
        }
        Box(modifier = Modifier.fillMaxWidth().padding(12.dp)) {
            IndexPickerActions(selection.selectedPerekId, callbacks.onDismiss, callbacks.onPerekChosen)
        }
    }
}

@Composable
private fun IndexPickerHeaderRow(compactHeight: Boolean) {
    Row(modifier = Modifier.padding(bottom = if (compactHeight) 0.dp else 4.dp)) {
        PickerColumnHeader("קטגוריה", Modifier.weight(GROUP_COLUMN_WEIGHT))
        PickerColumnHeader("ספר", Modifier.weight(SEFER_COLUMN_WEIGHT))
        PickerColumnHeader("פרק", Modifier.weight(PEREK_COLUMN_WEIGHT))
    }
}

@Composable
private fun PickerColumnHeader(label: String, modifier: Modifier) {
    Text(
        text = label,
        modifier = modifier,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.labelMedium,
        textAlign = TextAlign.Center,
    )
}

@Composable
private fun IndexPickerActions(
    selectedPerekId: Int?,
    onDismiss: () -> Unit,
    onPerekChosen: (Int) -> Unit,
) {
    val palette = indexPickerPalette(isSystemInDarkTheme())
    val buttonShape = RoundedCornerShape(16.dp)
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        OutlinedButton(
            onClick = onDismiss,
            modifier = Modifier
                .weight(1f)
                .heightIn(min = PICKER_MIN_TOUCH_TARGET.dp)
                .automationResourceId("PerekPickerCancel", CANCEL_COPY),
            shape = buttonShape,
            border = BorderStroke(1.dp, palette.actionStroke),
            colors = ButtonDefaults.outlinedButtonColors(
                containerColor = palette.actionSurface,
                contentColor = palette.actionInk,
            ),
        ) {
            Text(CANCEL_COPY, fontSize = 16.sp)
        }
        Button(
            onClick = { selectedPerekId?.let(onPerekChosen) },
            enabled = selectedPerekId != null,
            modifier = Modifier
                .weight(1f)
                .heightIn(min = PICKER_MIN_TOUCH_TARGET.dp)
                .automationResourceId("PerekPickerConfirm", CONFIRM_COPY),
            shape = buttonShape,
            colors = ButtonDefaults.buttonColors(containerColor = palette.brand, contentColor = Color.White),
        ) {
            Text(CONFIRM_COPY, fontSize = 16.sp)
        }
    }
}

private const val SHEET_HEIGHT_RATIO = 0.86f
private const val FULL_HEIGHT_RATIO = 1f
