package com.tanah.daily929.dev.shell.preferences

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.parasha.MinhagOption
import com.tanah.daily929.dev.parasha.MinhagPreferences
import com.tanah.daily929.dev.shell.FluentGlyph
import com.tanah.daily929.dev.shell.FluentIcons
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.theme.MauiAccentOnDark
import com.tanah.daily929.dev.shell.theme.MauiGray100
import com.tanah.daily929.dev.shell.theme.MauiGray300
import com.tanah.daily929.dev.shell.theme.MauiGray400
import com.tanah.daily929.dev.shell.theme.MauiGray500
import com.tanah.daily929.dev.shell.theme.MauiGray600
import com.tanah.daily929.dev.shell.theme.MauiGray900
import com.tanah.daily929.dev.shell.theme.MauiPrimary
import com.tanah.daily929.dev.shell.theme.MauiSecondary
import com.tanah.daily929.dev.shell.theme.MauiTertiary

/** The על הפרק family: startup perek, reading customs, recitation, masora and inline commentary. */
@Composable
internal fun PerekPreferenceCards(state: ReadingPreferencesState) {
    StartupPerekOptions(state)
    if (state.minhagEditable) {
        MinhagPreferenceCard(state)
    }
    PreferenceCard("קריינות") {
        PreferenceSwitchRow(
            "QriynotEnabledSwitch",
            "השמעת קריינות",
            state.qriynotEnabled,
            { state.qriynotEnabled = it },
            hint = "לחיצה על פסוק או על סמל האוזניות משמיעה את ההקלטה",
        )
    }
    PreferenceCard("מסורה על הפרק") {
        PreferenceSwitchRow(
            "MasoraMenuEnabledSwitch",
            "הצגת מסורה על הפרק",
            state.masoraEnabled,
            { state.masoraEnabled = it },
        )
    }
}

@Composable
private fun StartupPerekOptions(state: ReadingPreferencesState) {
    PreferenceSection("הפרק שיוצג בעת הפעלת היישומון") {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            StartupPerekOption(
                automationId = "PerekTodaysOption",
                title = "הפרק של היום",
                subtitle = "הפרק המשויך לתאריך של היום",
                selected = state.perekToLoad == PerekCatalog.PEREK_TO_LOAD_TODAYS,
                onSelect = { state.perekToLoad = PerekCatalog.PEREK_TO_LOAD_TODAYS },
            )
            StartupPerekOption(
                automationId = "PerekLastLearntOption",
                title = "האחרון שלמדתי",
                subtitle = "ממשיכים מאיפה שעצרתם",
                selected = state.perekToLoad == PerekCatalog.PEREK_TO_LOAD_LAST_LEARNT,
                onSelect = { state.perekToLoad = PerekCatalog.PEREK_TO_LOAD_LAST_LEARNT },
            )
        }
    }
}

@Composable
private fun StartupPerekOption(
    automationId: String,
    title: String,
    subtitle: String,
    selected: Boolean,
    onSelect: () -> Unit,
) {
    val dark = isSystemInDarkTheme()
    val accent = if (dark) MauiAccentOnDark else MauiPrimary
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .automationResourceId(automationId, title)
            .selectable(selected = selected, role = Role.RadioButton, onClick = onSelect),
        shape = RoundedCornerShape(10.dp),
        color = when {
            selected && dark -> MauiTertiary
            selected -> MauiSecondary
            dark -> MauiGray900
            else -> Color.White
        },
        border = BorderStroke(
            width = 1.5.dp,
            color = if (selected) accent else if (dark) MauiGray600 else MauiGray300,
        ),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            FluentGlyph(
                glyph = if (selected) FluentIcons.CHECKMARK_CIRCLE else FluentIcons.CIRCLE,
                color = if (selected) accent else if (dark) MauiGray500 else MauiGray400,
                size = 22.sp,
                modifier = Modifier.clearAndSetSemantics {},
            )
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = title,
                    style = MaterialTheme.typography.bodyLarge,
                    color = if (dark) MauiGray100 else MauiGray900,
                )
                Text(
                    text = subtitle,
                    style = MaterialTheme.typography.bodySmall,
                    color = if (dark) MauiGray400 else MauiGray500,
                )
            }
        }
    }
}

@Composable
private fun MinhagPreferenceCard(state: ReadingPreferencesState) {
    PreferenceCard("מנהגי קריאה", contentSpacingDp = 14) {
        MinhagPicker(
            label = "מנהג חלוקת העליות",
            automationId = "AliyahMinhagPicker",
            options = MinhagPreferences.aliyahOptions,
            selected = state.aliyahCustom,
            onSelect = { state.aliyahCustom = it },
        )
        Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
            MinhagPicker(
                label = "מנהג קריאת ההפטרה",
                automationId = "HaftaraMinhagPicker",
                options = MinhagPreferences.haftaraOptions,
                selected = state.haftaraCustom,
                onSelect = { state.haftaraCustom = it },
            )
            PreferenceHint("אם לא פורסמה הפטרה נפרדת למנהג הנבחר, מוצגות ההפטרות הכלליות של הפרשה.")
        }
    }
}

@Composable
private fun MinhagPicker(
    label: String,
    automationId: String,
    options: List<MinhagOption>,
    selected: String,
    onSelect: (String) -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    val selectedLabel = options.firstOrNull { it.id == selected }?.label ?: options.first().label
    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
        Text(label, style = MaterialTheme.typography.bodyLarge, color = MaterialTheme.colorScheme.onSurface)
        Box {
            OutlinedButton(
                onClick = { expanded = true },
                modifier = Modifier
                    .fillMaxWidth()
                    .automationResourceId(automationId, label),
            ) {
                Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        text = selectedLabel,
                        modifier = Modifier.weight(1f),
                        color = MaterialTheme.colorScheme.onSurface,
                    )
                    FluentGlyph(
                        glyph = FluentIcons.CHEVRON_DOWN,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        size = 20.sp,
                        modifier = Modifier.clearAndSetSemantics {},
                    )
                }
            }
            DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
                options.forEach { option ->
                    DropdownMenuItem(
                        text = { Text(option.label) },
                        onClick = {
                            expanded = false
                            onSelect(option.id)
                        },
                    )
                }
            }
        }
    }
}
