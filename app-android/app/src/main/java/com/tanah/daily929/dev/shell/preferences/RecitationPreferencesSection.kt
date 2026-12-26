package com.tanah.daily929.dev.shell.preferences

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.rememberSliderState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.recitation.AndroidRecitationEnvironment
import com.tanah.daily929.dev.shell.automationResourceId
import kotlin.math.roundToInt

/** The קריינות preferences: the global switch, playback settings and installed recordings. */
@Composable
internal fun RecitationPreferencesSection(
    preferences: AppPreferences,
    environment: AndroidRecitationEnvironment,
) {
    val interaction = remember(environment) { RecitationPackInteraction(environment) }
    LaunchedEffect(interaction) { interaction.refresh() }
    Text(
        text = "קריינות",
        style = MaterialTheme.typography.titleMedium,
        color = MaterialTheme.colorScheme.primary,
        modifier = Modifier.padding(vertical = 8.dp),
    )
    OutlinedCard(modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PlaybackSettings(preferences)
        }
    }
    OutlinedCard(modifier = Modifier.fillMaxWidth().padding(top = 16.dp)) {
        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            InstalledRecordings(interaction)
        }
    }
}

@Composable
private fun PlaybackSettings(preferences: AppPreferences) {
    var enabled by remember { mutableStateOf(preferences.qriynotEnabled) }
    var speed by remember { mutableStateOf(preferences.recitationSpeed.toFloat()) }
    var volume by remember { mutableStateOf(preferences.recitationVolume.toFloat()) }
    var follow by remember { mutableStateOf(preferences.recitationAutoScroll) }
    SwitchRow("השמעת קריינות", "QriynotEnabledSwitch", enabled) {
        enabled = it
        preferences.qriynotEnabled = it
    }
    Text(
        text = "לחיצה על פסוק או על סמל האוזניות משמיעה את ההקלטה",
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    LabeledSlider(
        label = "מהירות",
        value = "${(speed * PERCENT).roundToInt() / PERCENT}×",
        name = "RecitationSpeedSlider",
        position = speed,
        range = 0.5f..2f,
    ) {
        speed = it
        preferences.recitationSpeed = it.toDouble()
    }
    LabeledSlider(
        label = "עוצמה",
        value = "${(volume * PERCENT).roundToInt()}%",
        name = "RecitationVolumeSlider",
        position = volume,
        range = 0f..1f,
    ) {
        volume = it
        preferences.recitationVolume = it.toDouble()
    }
    SwitchRow("גלילה אוטומטית בזמן הקריינות", "RecitationAutoScrollSwitch", follow) {
        follow = it
        preferences.recitationAutoScroll = it
    }
    PauseSettings(preferences)
}

@Composable
private fun PauseSettings(preferences: AppPreferences) {
    var pause by remember { mutableIntStateOf(preferences.recitationVersePauseMs) }
    SwitchRow("הפסקה בין פסוקים לפי ההקלטה", "RecitationOriginalPausesSwitch", pause < 0) {
        pause = if (it) -1 else 0
        preferences.recitationVersePauseMs = pause
    }
    if (pause >= 0) {
        LabeledSlider(
            label = "אורך הפסקה בין פסוקים",
            value = "${pause / MS_PER_SECOND} שניות",
            name = "RecitationPauseSlider",
            position = pause / MS_PER_SECOND,
            range = 0f..5f,
        ) {
            pause = (it * MS_PER_SECOND).roundToInt()
            preferences.recitationVersePauseMs = pause
        }
    }
    Text(
        text = "הפסקה מותאמת זמינה בפרקים עם חלוקה לפסוקים",
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

@Composable
private fun InstalledRecordings(interaction: RecitationPackInteraction) {
    // Reading the revision recomposes the summary after disk changes.
    val revision = interaction.revision
    val status = remember(revision) { interaction.status() }
    Text(text = "התקנת הקלטות", style = MaterialTheme.typography.bodyLarge)
    Text(text = status, modifier = Modifier.automationResourceId("RecitationSummaryState", status))
    if (interaction.failed) {
        Text(
            text = "לא ניתן להוריד את ההקלטה. בדקו את החיבור ונסו שוב.",
            color = MaterialTheme.colorScheme.error,
        )
    }
    val progress = interaction.progress
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (progress != null) {
            PackButton("ביטול (${progress.first}/${progress.second})", "RecitationCancelDownloadButton") {
                interaction.cancel()
            }
        } else if (interaction.available) {
            PackButton("הורדת כל ההקלטות", "RecitationDownloadAllButton") { interaction.downloadAll() }
            PackButton("הסרת ההקלטות", "RemoveAllRecitationButton") { interaction.removeAll() }
        }
    }
}

@Composable
private fun PackButton(label: String, name: String, onClick: () -> Unit) {
    OutlinedButton(onClick = onClick, modifier = Modifier.heightIn(min = 48.dp).automationResourceId(name)) {
        Text(label)
    }
}

@Composable
private fun SwitchRow(label: String, name: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
        Text(text = label, modifier = Modifier.weight(1f))
        Switch(
            checked = checked,
            onCheckedChange = onChange,
            modifier = Modifier.automationResourceId(name, label),
        )
    }
}

@Composable
private fun LabeledSlider(
    label: String,
    value: String,
    name: String,
    position: Float,
    range: ClosedFloatingPointRange<Float>,
    onChange: (Float) -> Unit,
) {
    Row(modifier = Modifier.fillMaxWidth()) {
        Text(text = label, modifier = Modifier.weight(1f))
        Text(text = value, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
    val state = rememberSliderState(value = position, trackRange = range)
    Slider(
        state = state,
        onValueChange = {
            state.value = it
            onChange(it)
        },
        modifier = Modifier.automationResourceId(name, label),
    )
}

private const val PERCENT = 100f
private const val MS_PER_SECOND = 1000f
