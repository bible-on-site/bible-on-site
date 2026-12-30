package com.tanah.daily929.dev.tanahpedia

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.shell.HingeClearAlertContent
import com.tanah.daily929.dev.shell.HingeClearAlertDialog

internal fun uniqueMapActionLabels(names: List<String>): List<String> {
    val reserved = names.toMutableSet()
    val seen = mutableSetOf<String>()
    return names.map { name ->
        if (seen.add(name)) {
            name
        } else {
            generateSequence(2) { it + 1 }.map { "$name ($it)" }.first(reserved::add)
        }
    }
}

@Composable
internal fun TanahpediaMapPlacePicker(places: List<PediaMapPlace>, select: (PediaMapPlace) -> Unit) {
    var expanded by remember(places) { mutableStateOf(false) }
    val title = "בחירת מקום במפה"
    TextButton(onClick = { expanded = true }) { Text(title) }
    if (expanded) {
        HingeClearAlertDialog(
            onDismissRequest = { expanded = false },
            content = HingeClearAlertContent(
                title = { Text(title) },
                text = {
                    LazyColumn(Modifier.heightIn(max = 320.dp)) {
                        items(places) { place ->
                            TextButton(
                                onClick = {
                                    expanded = false
                                    select(place)
                                },
                                modifier = Modifier.fillMaxWidth(),
                            ) { Text(place.label) }
                        }
                    }
                },
                confirmButton = { TextButton(onClick = { expanded = false }) { Text("סגירה") } },
            ),
        )
    }
}
