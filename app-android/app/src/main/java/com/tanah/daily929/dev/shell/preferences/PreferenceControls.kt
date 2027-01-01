package com.tanah.daily929.dev.shell.preferences

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.rememberSliderState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.theme.MauiAccentOnDark
import com.tanah.daily929.dev.shell.theme.MauiGray100
import com.tanah.daily929.dev.shell.theme.MauiGray200
import com.tanah.daily929.dev.shell.theme.MauiGray350
import com.tanah.daily929.dev.shell.theme.MauiGray500
import com.tanah.daily929.dev.shell.theme.MauiGray700
import com.tanah.daily929.dev.shell.theme.MauiGray900
import com.tanah.daily929.dev.shell.theme.MauiPrimary

/** A colored settings-section heading followed by one or more outlined cards. */
@Composable
internal fun PreferenceSection(title: String, content: @Composable ColumnScope.() -> Unit) {
    Column(modifier = Modifier.fillMaxWidth()) {
        Text(
            text = title,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.Bold,
            color = preferenceSectionColor(),
            modifier = Modifier
                .padding(start = 4.dp, bottom = 8.dp)
                .semantics { heading() },
        )
        Column(verticalArrangement = Arrangement.spacedBy(8.dp), content = content)
    }
}

/** One bordered settings card with the reference padding, radius and control rhythm. */
@Composable
internal fun PreferenceCardContainer(
    contentSpacingDp: Int = 12,
    content: @Composable ColumnScope.() -> Unit,
) {
    OutlinedCard(
        shape = RoundedCornerShape(12.dp),
        colors = CardDefaults.outlinedCardColors(containerColor = preferenceCardColor()),
        border = BorderStroke(1.dp, preferenceBorderColor()),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(contentSpacingDp.dp),
            content = content,
        )
    }
}

/** A colored section heading above one outlined settings card, matching the reference hierarchy. */
@Composable
internal fun PreferenceCard(
    title: String,
    contentSpacingDp: Int = 12,
    content: @Composable ColumnScope.() -> Unit,
) {
    PreferenceSection(title) {
        PreferenceCardContainer(contentSpacingDp, content)
    }
}

/** Secondary explanatory copy under a control. */
@Composable
internal fun PreferenceHint(text: String, modifier: Modifier = Modifier) {
    Text(
        text = text,
        style = MaterialTheme.typography.bodySmall,
        color = preferenceSecondaryInk(),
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
    trailingContent: (@Composable RowScope.() -> Unit)? = null,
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
            Text(label, style = MaterialTheme.typography.bodyLarge, color = preferenceInk())
        }
        trailingContent?.let { content ->
            Spacer(modifier = Modifier.width(8.dp))
            content()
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
    hint: String? = null,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = TOUCH_TARGET_DP.dp)
            .automationResourceId(automationId)
            .toggleable(value = checked, role = Role.Switch, onValueChange = onChange),
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = label,
                style = MaterialTheme.typography.bodyLarge,
                color = preferenceInk(),
            )
            if (hint != null) {
                PreferenceHint(hint)
            }
        }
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
    val description: String = label,
)

/** The change and reset callbacks of one numeric preference row. */
internal data class NumericPreferenceActions(
    val onChange: (Float) -> Unit,
    val onReset: () -> Unit,
)

/** Label, −/+ stepper, slider and reset for one numeric setting. */
@Composable
internal fun NumericPreference(
    setting: NumericSetting,
    value: Float,
    valueText: String,
    actions: NumericPreferenceActions,
    middleContent: (@Composable () -> Unit)? = null,
) {
    val onChange = actions.onChange
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        if (setting.label.isNotEmpty()) {
            Text(
                text = setting.label,
                style = MaterialTheme.typography.bodyLarge,
                color = preferenceInk(),
                modifier = Modifier.weight(1f),
            )
        }
        StepButton("-", ": הקטנה") { onChange(value - setting.step) }
        Text(
            text = valueText,
            style = MaterialTheme.typography.titleMedium,
            color = preferenceInk(),
            modifier = Modifier.automationResourceId(setting.valueId),
        )
        StepButton("+", ": הגדלה") { onChange(value + setting.step) }
        if (setting.label.isEmpty()) {
            Spacer(modifier = Modifier.weight(1f))
        }
        if (setting.resetId != null) {
            OutlinedButton(
                onClick = actions.onReset,
                modifier = Modifier
                    .heightIn(min = TOUCH_TARGET_DP.dp)
                    .automationResourceId(setting.resetId),
            ) {
                Text("איפוס")
            }
        }
    }
    middleContent?.invoke()
    val sliderState = rememberSliderState(value = value, trackRange = setting.range)
    SideEffect { sliderState.value = value }
    Slider(
        state = sliderState,
        onValueChange = onChange,
        modifier = Modifier
            .automationResourceId(setting.sliderId)
            .semantics { contentDescription = setting.description },
    )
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
