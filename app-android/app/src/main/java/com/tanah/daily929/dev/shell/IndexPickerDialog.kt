package com.tanah.daily929.dev.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.rememberBottomSheetState
import androidx.compose.material3.SheetValue
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CollectionInfo
import androidx.compose.ui.semantics.CollectionItemInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.collectionInfo
import androidx.compose.ui.semantics.collectionItemInfo
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.tanah.daily929.dev.catalog.CatalogPerek
import com.tanah.daily929.dev.catalog.PerekCatalog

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
    onDismiss: () -> Unit,
    onPerekChosen: (Int) -> Unit,
) {
    var selectedGroup by remember { mutableStateOf(SeferGroup.TORAH) }
    var selectedSeferKey by remember { mutableStateOf<Int?>(null) }
    var selectedPerekId by remember { mutableStateOf<Int?>(null) }
    var visiblePerakim by remember { mutableStateOf<List<CatalogPerek>>(emptyList()) }
    val sefarim = remember(catalog, selectedGroup) { sefarimFor(catalog, selectedGroup) }
    val selection = IndexPickerSelection(
        selectedGroup = selectedGroup,
        selectedSeferKey = selectedSeferKey,
        visiblePerakim = visiblePerakim,
        selectedPerekId = selectedPerekId,
    )
    val callbacks = IndexPickerCallbacks(
        onGroupSelected = { group ->
            selectedGroup = group
            selectedSeferKey = null
            selectedPerekId = null
            visiblePerakim = emptyList()
        },
        onSeferSelected = { key, perakim ->
            selectedSeferKey = key
            selectedPerekId = null
            visiblePerakim = perakim
        },
        onPerekSelected = { selectedPerekId = it },
    )
    val widthDp = with(LocalDensity.current) {
        LocalWindowInfo.current.containerSize.width.toDp().value
    }
    val useBottomSheet = ShellMotion.useBottomSheet(widthDp)
    if (useBottomSheet) {
        IndexPickerBottomSheet(selection, sefarim, callbacks, onDismiss, onPerekChosen)
    } else {
        IndexPickerCenteredDialog(selection, sefarim, callbacks, onDismiss, onPerekChosen)
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun IndexPickerBottomSheet(
    selection: IndexPickerSelection,
    sefarim: List<List<CatalogPerek>>,
    callbacks: IndexPickerCallbacks,
    onDismiss: () -> Unit,
    onPerekChosen: (Int) -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberBottomSheetState(
            initialValue = SheetValue.Hidden,
            enabledValues = setOf(SheetValue.Hidden, SheetValue.Expanded),
        ),
        containerColor = MaterialTheme.colorScheme.surface,
        tonalElevation = 3.dp,
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .fillMaxHeight(SHEET_HEIGHT_RATIO)
                .indexPickerRootSemantics(),
        ) {
            IndexPickerBody(
                selection = selection,
                sefarim = sefarim,
                callbacks = callbacks,
                onDismiss = onDismiss,
                onPerekChosen = onPerekChosen,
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
    onDismiss: () -> Unit,
    onPerekChosen: (Int) -> Unit,
) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Surface(
            modifier = Modifier
                .fillMaxWidth(DIALOG_WIDTH_RATIO)
                .widthIn(max = DIALOG_MAX_WIDTH.dp)
                .fillMaxHeight(DIALOG_HEIGHT_RATIO)
                .indexPickerRootSemantics(),
            shape = MaterialTheme.shapes.extraLarge,
            color = MaterialTheme.colorScheme.surface,
            tonalElevation = 6.dp,
        ) {
            IndexPickerBody(
                selection = selection,
                sefarim = sefarim,
                callbacks = callbacks,
                onDismiss = onDismiss,
                onPerekChosen = onPerekChosen,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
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
    onDismiss: () -> Unit,
    onPerekChosen: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val initialFocus = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        initialFocus.requestFocus()
    }
    Column(
        modifier = modifier
            .padding(horizontal = 12.dp)
            .padding(bottom = 12.dp)
            .testTag(ShellAutomation.resourceId("PerekPickerPopup"))
            .semantics { isTraversalGroup = true },
    ) {
        Text(
            text = PICKER_TITLE,
            modifier = Modifier
                .fillMaxWidth()
                .padding(vertical = 12.dp)
                .semantics { heading() },
            color = MaterialTheme.colorScheme.onSurface,
            fontWeight = FontWeight.Bold,
            style = MaterialTheme.typography.titleLarge,
            textAlign = TextAlign.Center,
        )
        IndexPickerHeaderRow()
        IndexPickerColumns(
            selection = selection,
            sefarim = sefarim,
            callbacks = callbacks,
            initialFocus = initialFocus,
            modifier = Modifier.weight(1f),
        )
        IndexPickerActions(selection.selectedPerekId, onDismiss, onPerekChosen)
    }
}

@Composable
private fun IndexPickerHeaderRow() {
    Row(modifier = Modifier.padding(bottom = 4.dp)) {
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
    Row(
        modifier = Modifier.padding(top = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        OutlinedButton(
            onClick = onDismiss,
            modifier = Modifier
                .weight(1f)
                .heightIn(min = PICKER_MIN_TOUCH_TARGET.dp)
                .automationResourceId("PerekPickerCancel", CANCEL_COPY),
        ) {
            Text(CANCEL_COPY)
        }
        Button(
            onClick = { selectedPerekId?.let(onPerekChosen) },
            enabled = selectedPerekId != null,
            modifier = Modifier
                .weight(1f)
                .heightIn(min = PICKER_MIN_TOUCH_TARGET.dp)
                .automationResourceId("PerekPickerConfirm", CONFIRM_COPY),
        ) {
            Text(CONFIRM_COPY)
        }
    }
}

private fun sefarimFor(catalog: PerekCatalog, group: SeferGroup): List<List<CatalogPerek>> =
    catalog.perakim.values
        .filter { it.seferId in group.fromSefer..group.toSefer }
        .groupBy { it.seferId }
        .toSortedMap()
        .values
        .map { parts -> parts.sortedBy { it.perekId } }

private const val DIALOG_WIDTH_RATIO = 0.92f
private const val DIALOG_HEIGHT_RATIO = 0.75f
private const val SHEET_HEIGHT_RATIO = 0.86f
private const val DIALOG_MAX_WIDTH = 560
