package com.tanah.daily929.dev.search.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.search.SearchKind
import com.tanah.daily929.dev.search.SearchKindAvailability

/**
 * The three filter sheets of the unified search surface — kinds, books and
 * options — the exact port of the reference sheet contents: select-all rows,
 * per-kind availability reasons on unavailable rows, three sefer groups and
 * the result-limit picker. Every toggle re-runs the open search immediately.
 */

@Composable
internal fun KindsSheet(state: SearchScreenState, onTouched: () -> Unit) {
    val online = state.networkAvailable
    val pack = state.commentaryPackAvailable
    Column(
        modifier = Modifier
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 8.dp),
    ) {
        SelectAllRow(
            checked = state.filters.allAvailableKindsEnabled { kind ->
                SearchKindAvailability.isAvailable(kind, online, pack)
            },
            automationId = "SearchKindsSelectAll",
        ) { select ->
            state.filters.setAvailableKindsEnabled(select) { kind ->
                SearchKindAvailability.isAvailable(kind, online, pack)
            }
            onTouched()
            state.onFiltersChanged()
        }
        for (kind in SearchKind.sheetOrder) {
            val reason = SearchKindAvailability.unavailableReason(kind, online, pack)
            KindRow(
                kind = kind,
                reason = reason,
                enabled = state.filters.isKindEnabled(kind),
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
    enabled: Boolean,
    onToggle: (Boolean) -> Unit,
) {
    var checked by remember(kind, enabled) { mutableStateOf(enabled) }
    Row(
        verticalAlignment = Alignment.Top,
        modifier = Modifier
            .fillMaxWidth()
            .clickable {
                checked = !checked
                onToggle(checked)
            }
            .padding(vertical = 4.dp),
    ) {
        Checkbox(
            checked = checked,
            onCheckedChange = {
                checked = it
                onToggle(it)
            },
            modifier = Modifier.testTag("SearchKind${kind.name}"),
        )
        Column {
            Text(kind.hebrewName, fontSize = 16.sp)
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
    Column(
        modifier = Modifier
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 8.dp),
    ) {
        SelectAllRow(
            checked = state.filters.allSefarimEnabled(),
            automationId = "SearchBooksSelectAll",
        ) { select ->
            state.filters.setAllSefarimEnabled(select)
            onTouched()
            state.onFiltersChanged()
        }
        for ((groupIndex, group) in SEFER_GROUPS.withIndex()) {
            Text(
                group.header,
                fontWeight = FontWeight.Bold,
                fontSize = 15.sp,
                modifier = Modifier.padding(top = 8.dp, bottom = 2.dp),
            )
            val groupSeferIds = group.first..group.last
            for (seferId in groupSeferIds) {
                val name = seferDisplayName(state, seferId) ?: continue
                SeferRow(
                    seferId = seferId,
                    name = name,
                    enabled = state.filters.isSeferEnabled(seferId),
                    onToggle = { enabled ->
                        state.filters.setSeferEnabled(seferId, enabled)
                        onTouched()
                        state.onFiltersChanged()
                    },
                )
            }
        }
    }
}

@Composable
private fun SeferRow(
    seferId: Int,
    name: String,
    enabled: Boolean,
    onToggle: (Boolean) -> Unit,
) {
    var checked by remember(seferId, enabled) { mutableStateOf(enabled) }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .clickable {
                checked = !checked
                onToggle(checked)
            }
            .padding(vertical = 2.dp),
    ) {
        Checkbox(
            checked = checked,
            onCheckedChange = {
                checked = it
                onToggle(it)
            },
            modifier = Modifier.testTag("SearchBook$seferId"),
        )
        Text(name, fontSize = 12.sp)
    }
}

@Composable
private fun SelectAllRow(
    checked: Boolean,
    automationId: String,
    onToggle: (Boolean) -> Unit,
) {
    var state by remember(checked) { mutableStateOf(checked) }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .clickable {
                state = !state
                onToggle(state)
            }
            .padding(vertical = 4.dp),
    ) {
        Checkbox(
            checked = state,
            onCheckedChange = {
                state = it
                onToggle(it)
            },
            modifier = Modifier.testTag(automationId),
        )
        Text(SearchCopy.SELECT_ALL, fontWeight = FontWeight.Bold, fontSize = 15.sp)
    }
}

@Composable
internal fun OptionsSheet(state: SearchScreenState) {
    Column(
        modifier = Modifier
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 16.dp, vertical = 8.dp),
    ) {
        Text(SearchCopy.MAX_RESULTS, fontSize = 15.sp)
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .padding(top = 4.dp)
                .testTag("SearchLimitPicker"),
        ) {
            StepperButton("−", enabled = state.resultsLimit > LIMIT_MIN) {
                state.resultsLimit = (state.resultsLimit - LIMIT_STEP).coerceAtLeast(LIMIT_MIN)
            }
            Text(
                "${state.resultsLimit}",
                fontSize = 15.sp,
                modifier = Modifier.padding(horizontal = 16.dp),
            )
            StepperButton("+", enabled = state.resultsLimit < LIMIT_MAX) {
                state.resultsLimit = (state.resultsLimit + LIMIT_STEP).coerceAtMost(LIMIT_MAX)
            }
        }
    }
}

@Composable
private fun StepperButton(label: String, enabled: Boolean, onClick: () -> Unit) {
    Text(
        label,
        fontSize = 20.sp,
        color = if (enabled) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 4.dp),
    )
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

private const val LIMIT_MIN = 5
private const val LIMIT_MAX = 50
private const val LIMIT_STEP = 5
