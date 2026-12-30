package com.tanah.daily929.dev.shell.preferences

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import com.tanah.daily929.dev.shell.automationResourceId

/** The הסתרת שם השם card: the master toggle and the per-name replacements. */
@Composable
internal fun DivineNameCard(state: ReadingPreferencesState) {
    PreferenceCard("הסתרת שם השם") {
        PreferenceSwitchRow("DivineNameMaskingSwitch", "הסתר שם השם", state.maskingEnabled) {
            state.maskingEnabled = it
        }
        if (state.maskingEnabled) {
            Column(modifier = Modifier.automationResourceId("DivineNameMaskingOptions")) {
                MaskedName.entries.forEach { MaskedNameOptions(state, it) }
            }
        }
    }
}

@Composable
private fun MaskedNameOptions(state: ReadingPreferencesState, name: MaskedName) {
    Text(name.title, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.primary)
    name.choices.forEach { choice ->
        PreferenceRadioRow(
            automationId = name.idPrefix + choice.idSuffix,
            label = name.label(choice),
            selected = state.choice(name) == choice,
            onSelect = { state.select(name, choice) },
        )
    }
    if (state.choice(name) == MaskChoice.CUSTOM) {
        OutlinedTextField(
            value = state.custom(name),
            onValueChange = { state.updateCustom(name, it) },
            singleLine = true,
            label = { Text("כינוי חלופי ל${name.title}") },
            modifier = Modifier
                .fillMaxWidth()
                .automationResourceId("${name.idPrefix}CustomEntry"),
        )
    }
}
