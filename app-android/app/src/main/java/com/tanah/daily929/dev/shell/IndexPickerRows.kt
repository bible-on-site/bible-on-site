package com.tanah.daily929.dev.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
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
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CollectionInfo
import androidx.compose.ui.semantics.CollectionItemInfo
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.collectionInfo
import androidx.compose.ui.semantics.collectionItemInfo
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.catalog.CatalogPerek

private const val MORE_ABOVE_DESCRIPTION = "יש עוד פריטים למעלה"
private const val MORE_BELOW_DESCRIPTION = "יש עוד פריטים למטה"
internal const val PICKER_MIN_TOUCH_TARGET = 48

internal data class PickerColumnAutomation(
    val listId: String,
    val upId: String,
    val downId: String,
)

internal data class PickerItemAutomation(
    val automationId: String,
    val rowIndex: Int,
)

@Composable
internal fun PickerColumn(
    automation: PickerColumnAutomation,
    itemCount: Int,
    modifier: Modifier,
    content: LazyListScope.() -> Unit,
) {
    val listState = rememberLazyListState()
    val canScrollBackward = listState.canScrollBackward
    val canScrollForward = listState.canScrollForward
    Column(modifier = modifier) {
        if (canScrollBackward) {
            PickerScrollArrow(
                automation.upId,
                true,
                MORE_ABOVE_DESCRIPTION,
            )
        }
        LazyColumn(
            modifier = Modifier
                .weight(1f)
                .testTag(ShellAutomation.resourceId(automation.listId))
                .semantics { collectionInfo = CollectionInfo(rowCount = itemCount, columnCount = 1) },
            state = listState,
            content = content,
        )
        if (canScrollForward) {
            PickerScrollArrow(
                automation.downId,
                false,
                MORE_BELOW_DESCRIPTION,
            )
        }
    }
}

@Composable
private fun PickerScrollArrow(
    automationId: String,
    up: Boolean,
    description: String,
) {
    Text(
        text = if (up) "⌃" else "⌄",
        modifier = Modifier
            .fillMaxWidth()
            .height(22.dp)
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
    automation: PickerItemAutomation,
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
            .automationResourceId(automation.automationId, label)
            .semantics {
                this.selected = selected
                collectionItemInfo = CollectionItemInfo(
                    rowIndex = automation.rowIndex,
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
    val onDismiss: () -> Unit,
    val onPerekChosen: (Int) -> Unit,
)

@Composable
internal fun IndexPickerColumns(
    selection: IndexPickerSelection,
    sefarim: List<List<CatalogPerek>>,
    callbacks: IndexPickerCallbacks,
    initialFocus: FocusRequester,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier.testTag(ShellAutomation.resourceId("PerekPickerCard")),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        GroupPickerColumn(
            selection,
            callbacks,
            initialFocus,
            Modifier.weight(GROUP_COLUMN_WEIGHT),
        )
        SeferPickerColumn(
            selection,
            sefarim,
            callbacks,
            Modifier.weight(SEFER_COLUMN_WEIGHT),
        )
        PerekPickerColumn(
            selection,
            callbacks,
            Modifier.weight(PEREK_COLUMN_WEIGHT),
        )
    }
}

@Composable
private fun GroupPickerColumn(
    selection: IndexPickerSelection,
    callbacks: IndexPickerCallbacks,
    initialFocus: FocusRequester,
    modifier: Modifier,
) {
    PickerColumn(
        automation = PickerColumnAutomation(
            listId = "PerekPickerGroupList",
            upId = "PerekPickerGroupUp",
            downId = "PerekPickerGroupDown",
        ),
        itemCount = SeferGroup.entries.size,
        modifier = modifier,
    ) {
        itemsIndexed(SeferGroup.entries.toList()) { index, group ->
            PickerItem(
                label = group.title,
                selected = group == selection.selectedGroup,
                automation = PickerItemAutomation("PickerGroupItem", index),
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
    modifier: Modifier,
) {
    PickerColumn(
        automation = PickerColumnAutomation(
            listId = "PerekPickerSeferList",
            upId = "PerekPickerSeferUp",
            downId = "PerekPickerSeferDown",
        ),
        itemCount = sefarim.size,
        modifier = modifier,
    ) {
        itemsIndexed(sefarim) { index, perakim ->
            val key = perakim.first().perekId
            PickerItem(
                label = perakim.first().seferName,
                selected = key == selection.selectedSeferKey,
                automation = PickerItemAutomation("PickerSeferItem", index),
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
    modifier: Modifier,
) {
    PickerColumn(
        automation = PickerColumnAutomation(
            listId = "PerekPickerPerekList",
            upId = "PerekPickerPerekUp",
            downId = "PerekPickerPerekDown",
        ),
        itemCount = selection.visiblePerakim.size,
        modifier = modifier,
    ) {
        itemsIndexed(selection.visiblePerakim) { index, perek ->
            PickerItem(
                label = perekPickerLabel(perek),
                selected = perek.perekId == selection.selectedPerekId,
                automation = PickerItemAutomation("PickerPerekItem", index),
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
