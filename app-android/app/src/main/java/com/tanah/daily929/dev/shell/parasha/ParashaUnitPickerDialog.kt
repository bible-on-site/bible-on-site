package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.paneTitle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.parasha.ParashaCatalog
import com.tanah.daily929.dev.parasha.ParashaSeferGroup
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.shell.DivisionReaderTouchHeight
import com.tanah.daily929.dev.shell.HingeClearDialog
import com.tanah.daily929.dev.shell.automationResourceId

private const val PICKER_TITLE = "בחירת פרשה"

@Composable
internal fun ParashaUnitPickerDialog(
    catalog: ParashaCatalog,
    currentUnit: ParashaUnit,
    onDismiss: () -> Unit,
    onUnitChosen: (Int) -> Unit,
) {
    val groups = remember(catalog) { catalog.seferGroups() }
    var seferId by rememberSaveable { mutableIntStateOf(currentUnit.seferId) }
    val group = groups.firstOrNull { it.seferId == seferId } ?: return
    HingeClearDialog(onDismissRequest = onDismiss) {
        Surface(
            modifier = Modifier.fillMaxWidth().automationResourceId("ParashaPickerPopup").semantics {
                testTagsAsResourceId = true
                paneTitle = PICKER_TITLE
            },
            shape = MaterialTheme.shapes.extraLarge,
        ) {
            Column(Modifier.padding(16.dp)) {
                Text(PICKER_TITLE, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                Row(
                    modifier = Modifier.padding(vertical = 8.dp).heightIn(max = 400.dp).weight(1f, fill = false),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    LazyColumn(Modifier.weight(1f).automationResourceId("ParashaPickerSeferList").selectableGroup()) {
                        items(groups, key = { it.seferId }) { sefer ->
                            ParashaPickerOption(
                                sefer.seferName,
                                "ParashaPickerSeferItem",
                                selected = sefer.seferId == group.seferId,
                            ) { seferId = sefer.seferId }
                        }
                    }
                    key(group.seferId) {
                        ParashaPickerUnits(group, currentUnit.unitId, onUnitChosen, Modifier.weight(1f))
                    }
                }
                TextButton(
                    onClick = onDismiss,
                    modifier = Modifier.align(Alignment.End).automationResourceId("ParashaPickerCancel"),
                ) { Text("ביטול") }
            }
        }
    }
}

@Composable
private fun ParashaPickerUnits(
    group: ParashaSeferGroup,
    currentUnitId: Int,
    onUnitChosen: (Int) -> Unit,
    modifier: Modifier,
) {
    val currentIndex = group.units.indexOfFirst { it.unitId == currentUnitId }
    LazyColumn(
        modifier.automationResourceId("ParashaPickerUnitList").selectableGroup(),
        state = rememberLazyListState(initialFirstVisibleItemIndex = currentIndex.coerceAtLeast(0)),
    ) {
        items(group.units, key = { it.unitId }) { unit ->
            ParashaPickerOption(unit.heading, "ParashaPickerUnitItem", selected = unit.unitId == currentUnitId) {
                onUnitChosen(unit.unitId)
            }
        }
    }
}

@Composable
private fun ParashaPickerOption(label: String, id: String, selected: Boolean, onClick: () -> Unit) {
    Surface(
        color = if (selected) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surface,
        shape = MaterialTheme.shapes.small,
    ) {
        Box(
            modifier = Modifier.fillMaxWidth().heightIn(min = DivisionReaderTouchHeight)
                .selectable(selected = selected, role = Role.Button, onClick = onClick)
                .automationResourceId(id)
                .padding(horizontal = 8.dp, vertical = 4.dp),
            contentAlignment = Alignment.CenterStart,
        ) {
            Text(label)
        }
    }
}
