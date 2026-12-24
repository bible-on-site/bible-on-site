package com.tanah.daily929.dev.shell

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.catalog.CatalogPerek
import com.tanah.daily929.dev.catalog.PerekCatalog

private const val FIRST_SEFER_ID = 1
private const val LAST_TORAH_SEFER_ID = 5
private const val LAST_NEVIIM_SEFER_ID = 24
private const val LAST_SEFER_ID = 35
private const val CONFIRM_COPY = "פתח פרק"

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
 * The cascading 929 index picker as a Material 3 dialog — group
 * (תורה/נביאים/כתובים) → sefer → perek exactly like the reference. It is a
 * page-owned transient surface: dismissal never navigates; confirming a perek
 * is the only navigation edge.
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

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Surface(
            modifier = Modifier
                .fillMaxWidth(DIALOG_WIDTH_RATIO)
                .fillMaxHeight(DIALOG_HEIGHT_RATIO)
                .testTag(ShellAutomation.resourceId("HomeIndexPicker"))
                .semantics { testTagsAsResourceId = true },
            shape = MaterialTheme.shapes.large,
            color = MaterialTheme.colorScheme.surface,
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(12.dp)
                    .testTag(ShellAutomation.resourceId("PerekPickerPopup")),
            ) {
                IndexPickerColumns(
                    selection = IndexPickerSelection(
                        selectedGroup = selectedGroup,
                        selectedSeferKey = selectedSeferKey,
                        visiblePerakim = visiblePerakim,
                        selectedPerekId = selectedPerekId,
                    ),
                    sefarim = sefarim,
                    callbacks = IndexPickerCallbacks(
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
                    ),
                    modifier = Modifier.weight(1f),
                )
                IndexPickerConfirmButton(selectedPerekId, onPerekChosen)
            }
        }
    }
}

@Composable
private fun IndexPickerConfirmButton(selectedPerekId: Int?, onPerekChosen: (Int) -> Unit) {
    Button(
        onClick = { selectedPerekId?.let(onPerekChosen) },
        enabled = selectedPerekId != null,
        modifier = Modifier
            .fillMaxWidth()
            .padding(top = 12.dp),
    ) {
        Text(CONFIRM_COPY)
    }
}

private data class IndexPickerSelection(
    val selectedGroup: SeferGroup,
    val selectedSeferKey: Int?,
    val visiblePerakim: List<CatalogPerek>,
    val selectedPerekId: Int?,
)

private data class IndexPickerCallbacks(
    val onGroupSelected: (SeferGroup) -> Unit,
    val onSeferSelected: (Int, List<CatalogPerek>) -> Unit,
    val onPerekSelected: (Int) -> Unit,
)

@Composable
private fun IndexPickerColumns(
    selection: IndexPickerSelection,
    sefarim: List<List<CatalogPerek>>,
    callbacks: IndexPickerCallbacks,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier.testTag(ShellAutomation.resourceId("PerekPickerCard")),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        PickerColumn("PerekPickerGroupList", Modifier.weight(1f)) {
            items(SeferGroup.entries.toList()) { group ->
                PickerItem(group.title, group == selection.selectedGroup) {
                    callbacks.onGroupSelected(group)
                }
            }
        }
        PickerColumn("PerekPickerSeferList", Modifier.weight(1f)) {
            items(sefarim) { perakim ->
                val key = perakim.first().perekId
                PickerItem(perakim.first().seferName, key == selection.selectedSeferKey) {
                    callbacks.onSeferSelected(key, perakim)
                }
            }
        }
        PickerColumn("PerekPickerPerekList", Modifier.weight(1f)) {
            items(selection.visiblePerakim) { perek ->
                PickerItem(perekPickerLabel(perek), perek.perekId == selection.selectedPerekId) {
                    callbacks.onPerekSelected(perek.perekId)
                }
            }
        }
    }
}

@Composable
private fun PickerColumn(
    automationId: String,
    modifier: Modifier,
    content: androidx.compose.foundation.lazy.LazyListScope.() -> Unit,
) {
    LazyColumn(
        modifier = modifier.testTag(ShellAutomation.resourceId(automationId)),
        content = content,
    )
}

@Composable
private fun PickerItem(label: String, selected: Boolean, onClick: () -> Unit) {
    val background = if (selected) MaterialTheme.colorScheme.secondaryContainer else Color.Transparent
    Text(
        text = label,
        modifier = Modifier
            .fillMaxWidth()
            .clip(MaterialTheme.shapes.small)
            .background(background)
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        color = MaterialTheme.colorScheme.onSurface,
        style = MaterialTheme.typography.bodyLarge,
    )
}

private fun sefarimFor(catalog: PerekCatalog, group: SeferGroup): List<List<CatalogPerek>> =
    catalog.perakim.values
        .filter { it.seferId in group.fromSefer..group.toSefer }
        .groupBy { it.seferId }
        .toSortedMap()
        .values
        .map { parts -> parts.sortedBy { it.perekId } }

private fun perekPickerLabel(perek: CatalogPerek): String {
    val number = Gematria.toLetters(perek.perekNumber)
    return if (perek.additional == null) {
        number
    } else {
        "${Gematria.toLetters(perek.additional)} $number"
    }
}

private const val DIALOG_WIDTH_RATIO = 0.92f
private const val DIALOG_HEIGHT_RATIO = 0.75f
