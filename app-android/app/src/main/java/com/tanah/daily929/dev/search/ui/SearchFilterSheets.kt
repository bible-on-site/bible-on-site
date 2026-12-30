package com.tanah.daily929.dev.search.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TriStateCheckbox
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.state.ToggleableState
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.search.SearchFilterState
import com.tanah.daily929.dev.search.SearchKind
import com.tanah.daily929.dev.search.SearchKindAvailability
import com.tanah.daily929.dev.search.availableKindSelection

/**
 * The four filter sheets of the unified search surface — kinds, books,
 * options and result order — the exact port of the reference sheet contents:
 * tri-state select-all rows, scoped kind rows with availability reasons, one
 * bold master row per sefer group, and the result-limit picker. Every toggle
 * re-runs the open search immediately.
 */

@Composable
internal fun KindsSheet(state: SearchScreenState, onTouched: () -> Unit) {
    // Subscribe to the imperative controller's mutation tick before deriving
    // any master or row state; child toggles must update the parents in the
    // same recomposition exactly like the reference sheet.
    state.filterVersion
    state.prerequisiteVersion
    val online = state.networkAvailable
    val pack = state.commentaryPackAvailable
    val available: (SearchKind) -> Boolean = { kind ->
        SearchKindAvailability.isAvailable(kind, online, pack)
    }
    val availableSelection = state.filters.availableKindSelection(available)
    val selectedAvailable = availableSelection.selected
    val totalAvailable = availableSelection.total
    Column(
        modifier = Modifier
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 8.dp),
    ) {
        SelectAllRow(
            state = deriveTriState(selectedAvailable, totalAvailable),
            enabled = totalAvailable > 0,
            automationId = SearchAutomation.KINDS_SELECT_ALL,
        ) { select ->
            state.filters.setAvailableKindsEnabled(select, available)
            onTouched()
            state.onFiltersChanged()
        }
        for (kind in state.filters.scope.visibleKinds()) {
            val reason = SearchKindAvailability.unavailableReason(kind, online, pack)
            KindRow(
                kind = kind,
                reason = reason,
                checked = state.filters.isKindEnabled(kind),
                rowEnabled = reason == null,
                onToggle = { enabled ->
                    state.filters.setKindEnabled(kind, enabled)
                    onTouched()
                    state.onFiltersChanged()
                },
            )
        }
    }
}

@Composable
private fun KindRow(
    kind: SearchKind,
    reason: String?,
    checked: Boolean,
    rowEnabled: Boolean,
    onToggle: (Boolean) -> Unit,
) {
    Row(
        verticalAlignment = Alignment.Top,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(enabled = rowEnabled) { onToggle(!checked) }
            .padding(vertical = 4.dp),
    ) {
        Checkbox(
            checked = checked,
            onCheckedChange = null,
            enabled = rowEnabled,
            modifier = Modifier.testTag(SearchAutomation.kind(kind)),
        )
        Column {
            Text(
                kind.hebrewName,
                fontSize = 16.sp,
                color = if (rowEnabled) {
                    MaterialTheme.colorScheme.onSurface
                } else {
                    MaterialTheme.colorScheme.onSurfaceVariant
                },
            )
            if (reason != null) {
                Text(
                    reason,
                    fontSize = 12.sp,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@Composable
internal fun BooksSheet(state: SearchScreenState, onTouched: () -> Unit) {
    state.filterVersion
    val totalSefarim = SearchFilterState.LAST_SEFER_ID - SearchFilterState.FIRST_SEFER_ID + 1
    Column(
        modifier = Modifier
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 8.dp),
    ) {
        SelectAllRow(
            state = deriveTriState(state.filters.selectedSeferCount(), totalSefarim),
            enabled = true,
            automationId = SearchAutomation.BOOKS_SELECT_ALL,
        ) { select ->
            state.filters.setAllSefarimEnabled(select)
            onTouched()
            state.onFiltersChanged()
        }
        Row(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier
                .fillMaxWidth()
                .padding(top = 4.dp),
        ) {
            for ((groupIndex, group) in SEFER_GROUPS.withIndex()) {
                SeferGroupColumn(
                    state = state,
                    group = group,
                    groupKey = groupIndex + 1,
                    onTouched = onTouched,
                    modifier = Modifier.weight(1f),
                )
            }
        }
    }
}

@Composable
private fun SeferGroupColumn(
    state: SearchScreenState,
    group: SeferGroup,
    groupKey: Int,
    onTouched: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val groupSeferIds = group.first..group.last
    val groupChecked = groupSeferIds.all(state.filters::isSeferEnabled)
    Column(modifier = modifier) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .clickable { toggleSeferGroup(state, groupSeferIds, !groupChecked, onTouched) }
                .padding(vertical = 4.dp),
        ) {
            Checkbox(
                checked = groupChecked,
                onCheckedChange = null,
                modifier = Modifier.testTag(SearchAutomation.group(groupKey)),
            )
            Text(group.header, fontWeight = FontWeight.Bold, fontSize = 15.sp)
        }
        for (seferId in groupSeferIds) {
            val name = seferDisplayName(state, seferId) ?: continue
            SeferRow(
                seferId = seferId,
                name = name,
                checked = state.filters.isSeferEnabled(seferId),
                onToggle = { enabled ->
                    state.filters.setSeferEnabled(seferId, enabled)
                    onTouched()
                    state.onFiltersChanged()
                },
            )
        }
    }
}

private fun toggleSeferGroup(
    state: SearchScreenState,
    seferIds: IntRange,
    enabled: Boolean,
    onTouched: () -> Unit,
) {
    for (seferId in seferIds) {
        state.filters.setSeferEnabled(seferId, enabled)
    }
    onTouched()
    state.onFiltersChanged()
}

@Composable
private fun SeferRow(
    seferId: Int,
    name: String,
    checked: Boolean,
    onToggle: (Boolean) -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .clickable { onToggle(!checked) }
            .padding(vertical = 2.dp),
    ) {
        Checkbox(
            checked = checked,
            onCheckedChange = null,
            modifier = Modifier.testTag(SearchAutomation.book(seferId)),
        )
        Text(name, fontSize = 12.sp)
    }
}

@Composable
private fun SelectAllRow(
    state: ToggleableState,
    enabled: Boolean,
    automationId: String,
    onToggle: (Boolean) -> Unit,
) {
    // The reference contract is not tri-state cycling: a tap selects
    // everything unless the set is already fully selected.
    val nextChecked = state != ToggleableState.On
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(enabled = enabled) { onToggle(nextChecked) }
            .padding(vertical = 4.dp),
    ) {
        TriStateCheckbox(
            state = state,
            onClick = null,
            enabled = enabled,
            modifier = Modifier.testTag(automationId),
        )
        Text(SearchCopy.SELECT_ALL, fontWeight = FontWeight.Bold, fontSize = 15.sp)
    }
}

/** Parent state derivation of the reference `TriStateCheckBox`: none off, all on, partial indeterminate. */
internal fun deriveTriState(selected: Int, total: Int): ToggleableState = when {
    total <= 0 || selected <= 0 -> ToggleableState.Off
    selected >= total -> ToggleableState.On
    else -> ToggleableState.Indeterminate
}

/** Display-name lookup through the composition-installed catalog edge — rows it cannot name are hidden. */
private fun seferDisplayName(state: SearchScreenState, seferId: Int): String? =
    state.seferNameLookup?.invoke(seferId)

/** Torah 1-5, Neviim 6-24, Ketuvim 25-35 — the exact reference ranges. */
internal data class SeferGroup(val header: String, val first: Int, val last: Int)

internal val SEFER_GROUPS = listOf(
    SeferGroup(SearchCopy.GROUP_TORAH, 1, 5),
    SeferGroup(SearchCopy.GROUP_NEVIIM, 6, 24),
    SeferGroup(SearchCopy.GROUP_KETUVIM, 25, 35),
)
