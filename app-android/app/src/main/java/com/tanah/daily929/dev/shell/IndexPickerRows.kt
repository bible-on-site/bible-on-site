package com.tanah.daily929.dev.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CollectionInfo
import androidx.compose.ui.semantics.CollectionItemInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.collectionInfo
import androidx.compose.ui.semantics.collectionItemInfo
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.zIndex
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.catalog.CatalogPerek

private const val LIST_START_DESCRIPTION = "תחילת הרשימה"
private const val LIST_END_DESCRIPTION = "סוף הרשימה"
private const val MORE_ABOVE_DESCRIPTION = "יש עוד פריטים למעלה"
private const val MORE_BELOW_DESCRIPTION = "יש עוד פריטים למטה"
internal const val PICKER_MIN_TOUCH_TARGET = 48
private const val DEFAULT_SCROLL_INDICATOR_HEIGHT_DP = 22f

/** Heights the non-interactive boundary indicators can occupy without shrinking rows below 48dp. */
internal fun pickerScrollIndicatorHeightDp(columnHeightDp: Float): Float {
    val defaultColumnHeight = PICKER_MIN_TOUCH_TARGET + DEFAULT_SCROLL_INDICATOR_HEIGHT_DP * 2
    if (columnHeightDp >= defaultColumnHeight) {
        return DEFAULT_SCROLL_INDICATOR_HEIGHT_DP
    }
    return ((columnHeightDp - PICKER_MIN_TOUCH_TARGET) / 2f).coerceAtLeast(0f)
}

@Composable
internal fun PickerColumn(
    automationId: String,
    upAutomationId: String,
    downAutomationId: String,
    itemCount: Int,
    indicatorHeightDp: Float,
    modifier: Modifier,
    content: LazyListScope.() -> Unit,
) {
    val listState = rememberLazyListState()
    val canScrollBackward by remember { derivedStateOf { listState.canScrollBackward } }
    val canScrollForward by remember { derivedStateOf { listState.canScrollForward } }
    Column(modifier = modifier.fillMaxHeight()) {
        PickerScrollArrow(
            upAutomationId,
            true,
            canScrollBackward,
            if (canScrollBackward) MORE_ABOVE_DESCRIPTION else LIST_START_DESCRIPTION,
            indicatorHeightDp,
        )
        LazyColumn(
            modifier = Modifier
                .weight(1f)
                .testTag(ShellAutomation.resourceId(automationId))
                .semantics { collectionInfo = CollectionInfo(rowCount = itemCount, columnCount = 1) },
            state = listState,
            content = content,
        )
        PickerScrollArrow(
            downAutomationId,
            false,
            canScrollForward,
            if (canScrollForward) MORE_BELOW_DESCRIPTION else LIST_END_DESCRIPTION,
            indicatorHeightDp,
        )
    }
}

@Composable
private fun PickerScrollArrow(
    automationId: String,
    up: Boolean,
    active: Boolean,
    description: String,
    heightDp: Float,
) {
    Text(
        text = if (up) "⌃" else "⌄",
        modifier = Modifier
            .fillMaxWidth()
            .height(heightDp.dp)
            // Scrolled rows may otherwise occlude the active boundary arrow from accessibility.
            .zIndex(1f)
            .alpha(if (active) ACTIVE_ARROW_ALPHA else INACTIVE_ARROW_ALPHA)
            .automationResourceId(automationId, description),
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        style = MaterialTheme.typography.labelMedium,
        textAlign = TextAlign.Center,
    )
}

@Composable
internal fun PickerItem(
    label: String,
    selected: Boolean,
    automationId: String,
    rowIndex: Int,
    focusRequester: FocusRequester? = null,
    onClick: () -> Unit,
) {
    val background = if (selected) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent
    val textColor = if (selected) {
        MaterialTheme.colorScheme.onSecondaryContainer
    } else {
        MaterialTheme.colorScheme.onSurface
    }
    Text(
        text = label,
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = PICKER_MIN_TOUCH_TARGET.dp)
            .clip(MaterialTheme.shapes.small)
            .background(background)
            .then(if (focusRequester == null) Modifier else Modifier.focusRequester(focusRequester))
            .automationResourceId(automationId, label)
            .semantics {
                this.selected = selected
                collectionItemInfo = CollectionItemInfo(
                    rowIndex = rowIndex,
                    rowSpan = 1,
                    columnIndex = 0,
                    columnSpan = 1,
                )
            }
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 10.dp),
        color = textColor,
        style = MaterialTheme.typography.bodyLarge,
        textAlign = TextAlign.Center,
    )
}

internal data class IndexPickerSelection(
    val selectedGroup: SeferGroup,
    val selectedSeferKey: Int?,
    val visiblePerakim: List<CatalogPerek>,
    val selectedPerekId: Int?,
)

internal data class IndexPickerCallbacks(
    val onGroupSelected: (SeferGroup) -> Unit,
    val onSeferSelected: (Int, List<CatalogPerek>) -> Unit,
    val onPerekSelected: (Int) -> Unit,
)

@Composable
internal fun IndexPickerColumns(
    selection: IndexPickerSelection,
    sefarim: List<List<CatalogPerek>>,
    callbacks: IndexPickerCallbacks,
    initialFocus: FocusRequester,
    modifier: Modifier = Modifier,
) {
    BoxWithConstraints(modifier = modifier.testTag(ShellAutomation.resourceId("PerekPickerCard"))) {
        // Whole-pixel rounding down: two fractional indicators rounding up could clip a 48dp row.
        val indicatorHeight = with(LocalDensity.current) {
            pickerScrollIndicatorHeightDp(maxHeight.value).dp.toPx().toInt().toDp().value
        }
        Row(
            modifier = Modifier.fillMaxSize(),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            GroupPickerColumn(
                selection,
                callbacks,
                initialFocus,
                indicatorHeight,
                Modifier.weight(GROUP_COLUMN_WEIGHT),
            )
            SeferPickerColumn(
                selection,
                sefarim,
                callbacks,
                indicatorHeight,
                Modifier.weight(SEFER_COLUMN_WEIGHT),
            )
            PerekPickerColumn(
                selection,
                callbacks,
                indicatorHeight,
                Modifier.weight(PEREK_COLUMN_WEIGHT),
            )
        }
    }
}

@Composable
private fun GroupPickerColumn(
    selection: IndexPickerSelection,
    callbacks: IndexPickerCallbacks,
    initialFocus: FocusRequester,
    indicatorHeightDp: Float,
    modifier: Modifier,
) {
    PickerColumn(
        automationId = "PerekPickerGroupList",
        upAutomationId = "PerekPickerGroupUp",
        downAutomationId = "PerekPickerGroupDown",
        itemCount = SeferGroup.entries.size,
        indicatorHeightDp = indicatorHeightDp,
        modifier = modifier,
    ) {
        itemsIndexed(SeferGroup.entries.toList()) { index, group ->
            PickerItem(
                label = group.title,
                selected = group == selection.selectedGroup,
                automationId = "PickerGroupItem",
                rowIndex = index,
                focusRequester = if (index == 0) initialFocus else null,
            ) {
                callbacks.onGroupSelected(group)
            }
        }
    }
}

@Composable
private fun SeferPickerColumn(
    selection: IndexPickerSelection,
    sefarim: List<List<CatalogPerek>>,
    callbacks: IndexPickerCallbacks,
    indicatorHeightDp: Float,
    modifier: Modifier,
) {
    PickerColumn(
        automationId = "PerekPickerSeferList",
        upAutomationId = "PerekPickerSeferUp",
        downAutomationId = "PerekPickerSeferDown",
        itemCount = sefarim.size,
        indicatorHeightDp = indicatorHeightDp,
        modifier = modifier,
    ) {
        itemsIndexed(sefarim) { index, perakim ->
            val key = perakim.first().perekId
            PickerItem(
                label = perakim.first().seferName,
                selected = key == selection.selectedSeferKey,
                automationId = "PickerSeferItem",
                rowIndex = index,
            ) {
                callbacks.onSeferSelected(key, perakim)
            }
        }
    }
}

@Composable
private fun PerekPickerColumn(
    selection: IndexPickerSelection,
    callbacks: IndexPickerCallbacks,
    indicatorHeightDp: Float,
    modifier: Modifier,
) {
    PickerColumn(
        automationId = "PerekPickerPerekList",
        upAutomationId = "PerekPickerPerekUp",
        downAutomationId = "PerekPickerPerekDown",
        itemCount = selection.visiblePerakim.size,
        indicatorHeightDp = indicatorHeightDp,
        modifier = modifier,
    ) {
        itemsIndexed(selection.visiblePerakim) { index, perek ->
            PickerItem(
                label = perekPickerLabel(perek),
                selected = perek.perekId == selection.selectedPerekId,
                automationId = "PickerPerekItem",
                rowIndex = index,
            ) {
                callbacks.onPerekSelected(perek.perekId)
            }
        }
    }
}

private fun perekPickerLabel(perek: CatalogPerek): String {
    val number = Gematria.toLetters(perek.perekNumber)
    return if (perek.additional == null) {
        number
    } else {
        "${Gematria.toLetters(perek.additional)} $number"
    }
}

internal const val GROUP_COLUMN_WEIGHT = 1f
internal const val SEFER_COLUMN_WEIGHT = 1.2f
internal const val PEREK_COLUMN_WEIGHT = 0.7f
private const val ACTIVE_ARROW_ALPHA = 1f
private const val INACTIVE_ARROW_ALPHA = 0.35f
