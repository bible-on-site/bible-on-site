package com.tanah.daily929.dev.shell.preferences

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.rememberSliderState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.shell.FluentGlyph
import com.tanah.daily929.dev.shell.FluentIcons
import com.tanah.daily929.dev.shell.automationResourceId
import kotlin.math.roundToInt

@Composable
internal fun RecitationPlaybackCard(
    preferences: AppPreferences,
    interaction: RecitationPackInteraction?,
    onOpenSound: () -> Unit,
    onOpenPacks: () -> Unit,
) {
    PreferenceCard("השמעה") {
        Column(
            modifier = Modifier.automationResourceId("RecitationPlaybackSettings"),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            PlaybackSettings(preferences)
        }
        PreferenceNavigationRow(
            automationId = "RecitationVolumeShortcut",
            description = "עוצמה",
            icon = FluentIcons.SPEAKER,
            title = "עוצמה",
            subtitle = "${(preferences.recitationVolume * PERCENT).roundToInt()}%",
            onClick = onOpenSound,
        )
    }
    PreferenceCard("הקלטות") {
        val installStateText = interaction?.let {
            it.revision
            it.installSummary()
        }.orEmpty()
        PreferenceNavigationRow(
            automationId = "RecitationInstallRow",
            description = "התקנת הקלטות",
            icon = FluentIcons.ARROW_DOWNLOAD,
            title = "התקנת הקלטות",
            subtitle = installStateText,
            subtitleAutomationId = "RecitationSummaryState",
            onClick = onOpenPacks,
        )
    }
}

@Composable
private fun PreferenceNavigationRow(
    automationId: String,
    description: String,
    icon: String,
    title: String,
    subtitle: String,
    onClick: () -> Unit,
    subtitleAutomationId: String? = null,
) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .automationResourceId(automationId, description)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(vertical = 6.dp),
    ) {
        FluentGlyph(icon, MaterialTheme.colorScheme.onSurfaceVariant, 22.sp)
        Spacer(modifier = Modifier.width(10.dp))
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = title,
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurface,
            )
            if (subtitle.isNotEmpty()) {
                Text(
                    text = subtitle,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = subtitleAutomationId?.let { Modifier.automationResourceId(it, subtitle) } ?: Modifier,
                )
            }
        }
        FluentGlyph(FluentIcons.CHEVRON_CIRCLE_LEFT, MaterialTheme.colorScheme.onSurfaceVariant, 20.sp)
    }
}

@Composable
private fun PlaybackSettings(preferences: AppPreferences) {
    var speed by remember { mutableStateOf(preferences.recitationSpeed.toFloat()) }
    var follow by remember { mutableStateOf(preferences.recitationAutoScroll) }
    LabeledSlider(
        label = "מהירות",
        value = "${recitationSpeedLabel(speed.toDouble())}×",
        name = "RecitationSpeedSlider",
        position = speed,
        range = 0.5f..2f,
    ) {
        speed = it
        preferences.recitationSpeed = it.toDouble()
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
    if (pause >= 0) {
        Row(modifier = Modifier.fillMaxWidth()) {
            Text(
                text = "אורך הפסקה בין פסוקים",
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.weight(1f),
            )
            Text(
                text = "${pause / MS_PER_SECOND} שניות",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
    SwitchRow("לפי ההקלטה", "RecitationOriginalPausesSwitch", pause < 0) {
        pause = if (it) -1 else 0
        preferences.recitationVersePauseMs = pause
    }
    if (pause >= 0) {
        BareSlider(
            name = "RecitationPauseSlider",
            description = "אורך הפסקה בין פסוקים",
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
internal fun SoundPreferencesCard(preferences: AppPreferences) {
    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        SoundChannelCard(
            icon = FluentIcons.HEADPHONES,
            title = "קריינות",
            sliderDescription = "עוצמת קריינות",
            sliderId = "RecitationVolumeSlider",
            initialVolume = preferences.recitationVolume.toFloat(),
        ) { preferences.recitationVolume = it.toDouble() }
        SoundChannelCard(
            icon = FluentIcons.DESKTOP_SPEAKER,
            title = "שיעורים מוקלטים",
            sliderDescription = "עוצמת שיעורים מוקלטים",
            sliderId = "LessonsVolumeSlider",
            initialVolume = preferences.lessonsVolume.toFloat(),
        ) { preferences.lessonsVolume = it.toDouble() }
    }
}

@Composable
private fun SoundChannelCard(
    icon: String,
    title: String,
    sliderDescription: String,
    sliderId: String,
    initialVolume: Float,
    onVolumeChange: (Float) -> Unit,
) {
    var volume by remember(initialVolume) { mutableStateOf(initialVolume) }
    PreferenceCardContainer(contentSpacingDp = 8) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
            FluentGlyph(
                glyph = icon,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                size = 22.sp,
            )
            Spacer(modifier = Modifier.width(10.dp))
            Text(
                text = title,
                style = MaterialTheme.typography.bodyLarge,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier
                    .weight(1f)
                    .semantics { heading() },
            )
            Text(
                text = "${(volume * PERCENT).roundToInt()}%",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        val sliderState = rememberSliderState(value = volume, trackRange = 0f..1f)
        Slider(
            state = sliderState,
            onValueChange = {
                sliderState.value = it
                volume = it
                onVolumeChange(it)
            },
            modifier = Modifier
                .automationResourceId(sliderId)
                .semantics { contentDescription = sliderDescription },
        )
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
private fun BareSlider(
    name: String,
    description: String,
    position: Float,
    range: ClosedFloatingPointRange<Float>,
    onChange: (Float) -> Unit,
) {
    val state = rememberSliderState(value = position, trackRange = range)
    Slider(
        state = state,
        onValueChange = {
            state.value = it
            onChange(it)
        },
        modifier = Modifier
            .automationResourceId(name)
            .semantics { contentDescription = description },
    )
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
