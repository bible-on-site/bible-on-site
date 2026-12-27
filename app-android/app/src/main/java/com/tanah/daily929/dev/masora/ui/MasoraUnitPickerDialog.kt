package com.tanah.daily929.dev.masora.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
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
import com.tanah.daily929.dev.masora.MasoraCatalog
import com.tanah.daily929.dev.shell.HingeClearDialog
import com.tanah.daily929.dev.shell.automationResourceId

@Composable
internal fun MasoraUnitPickerDialog(
    catalog: MasoraCatalog,
    onDismiss: () -> Unit,
    onUnitChosen: (Int) -> Unit,
) {
    var seferId by rememberSaveable { mutableStateOf<Int?>(null) }
    val selectedSefer = seferId
    val title = catalog.sefarim[selectedSefer] ?: "בחירת ספר"
    HingeClearDialog(onDismissRequest = onDismiss) {
        Surface(
            modifier = Modifier.fillMaxWidth().automationResourceId("MasoraUnitPickerDialog").semantics {
                testTagsAsResourceId = true
                paneTitle = title
            },
            shape = MaterialTheme.shapes.extraLarge,
        ) {
            Column(Modifier.padding(16.dp)) {
                Text(title, Modifier.semantics { heading() }, style = MaterialTheme.typography.titleLarge)
                key(selectedSefer) {
                    LazyColumn(Modifier.padding(vertical = 8.dp).heightIn(max = 400.dp).weight(1f, fill = false)) {
                        if (selectedSefer == null) {
                            items(catalog.sefarim.entries.toList(), key = { it.key }) { (id, name) ->
                                MasoraPickerOption(name) { seferId = id }
                            }
                        } else {
                            items(catalog.unitsForSefer(selectedSefer), key = { it.unitId }) { unit ->
                                MasoraPickerOption(unit.heading) { onUnitChosen(unit.unitId) }
                            }
                        }
                    }
                }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    if (selectedSefer != null) {
                        TextButton(onClick = { seferId = null }) { Text("חזרה לספרים") }
                    }
                    TextButton(onClick = onDismiss) { Text("סגירה") }
                }
            }
        }
    }
}

@Composable
private fun MasoraPickerOption(label: String, onClick: () -> Unit) {
    Box(
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp)
            .clickable(role = Role.Button, onClick = onClick).padding(horizontal = 8.dp, vertical = 4.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        Text(label)
    }
}
