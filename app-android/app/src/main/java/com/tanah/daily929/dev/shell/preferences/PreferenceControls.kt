package com.tanah.daily929.dev.shell.preferences

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberSliderState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.shell.automationResourceId

/** A titled settings card — the shared surface of the preference sections. */
@Composable
internal fun PreferenceCard(title: String, content: @Composable ColumnScope.() -> Unit) {
    Surface(
        shape = MaterialTheme.shapes.medium,
        tonalElevation = 1.dp,
        modifier = Modifier
            .fillMaxWidth()
            .padding(bottom = 16.dp),
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.semantics { heading() },
            )
            Spacer(modifier = Modifier.height(8.dp))
            content()
        }
    }
}

/** Secondary explanatory copy under a control. */
@Composable
internal fun PreferenceHint(text: String, modifier: Modifier = Modifier) {
    Text(
        text = text,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = modifier,
    )
}

/** A full-width radio row so the whole label is one touch target. */
@Composable
internal fun PreferenceRadioRow(
    automationId: String,
    label: String,
    selected: Boolean,
    onSelect: () -> Unit,
    hint: String? = null,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = TOUCH_TARGET_DP.dp)
            .automationResourceId(automationId)
            .selectable(selected = selected, role = Role.RadioButton, onClick = onSelect),
    ) {
        RadioButton(selected = selected, onClick = null)
        Column(modifier = Modifier.padding(start = 8.dp)) {
            Text(label, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurface)
            if (hint != null) {
                PreferenceHint(hint)
            }
        }
    }
}

/** A full-width switch row. */
@Composable
internal fun PreferenceSwitchRow(
    automationId: String,
    label: String,
    checked: Boolean,
    onChange: (Boolean) -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = TOUCH_TARGET_DP.dp)
            .automationResourceId(automationId)
            .toggleable(value = checked, role = Role.Switch, onValueChange = onChange),
    ) {
        Text(
            text = label,
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.weight(1f),
        )
        Switch(checked = checked, onCheckedChange = null)
    }
}

/** The descriptor of one numeric setting: its copy, automation ids, range and stepping. */
internal data class NumericSetting(
    val label: String,
    val valueId: String,
    val sliderId: String,
    val resetId: String?,
    val range: ClosedFloatingPointRange<Float>,
    val step: Float,
)

/** Label, −/+ stepper, slider and reset for one numeric setting. */
@Composable
internal fun NumericPreference(
    setting: NumericSetting,
    value: Float,
    valueText: String,
    onChange: (Float) -> Unit,
    onReset: () -> Unit,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text(
            text = setting.label,
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.weight(1f),
        )
        StepButton("-", "${setting.label}: הקטנה") { onChange(value - setting.step) }
        Text(
            text = valueText,
            style = MaterialTheme.typography.titleMedium,
            color = MaterialTheme.colorScheme.onSurface,
            modifier = Modifier.automationResourceId(setting.valueId),
        )
        StepButton("+", "${setting.label}: הגדלה") { onChange(value + setting.step) }
    }
    val sliderState = rememberSliderState(value = value, trackRange = setting.range)
    SideEffect { sliderState.value = value }
    Slider(
        state = sliderState,
        onValueChange = onChange,
        modifier = Modifier
            .automationResourceId(setting.sliderId)
            .semantics { contentDescription = setting.label },
    )
    if (setting.resetId != null) {
        TextButton(onClick = onReset, modifier = Modifier.automationResourceId(setting.resetId)) {
            Text("איפוס")
        }
    }
}

@Composable
private fun StepButton(symbol: String, description: String, onClick: () -> Unit) {
    OutlinedButton(
        onClick = onClick,
        modifier = Modifier
            .heightIn(min = TOUCH_TARGET_DP.dp)
            .semantics { contentDescription = description },
    ) {
        Text(symbol)
    }
}

private const val TOUCH_TARGET_DP = 48
