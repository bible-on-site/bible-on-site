package com.tanah.daily929.dev.shell.parasha

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.shell.DivisionPlaybackButton
import com.tanah.daily929.dev.shell.DivisionPlaybackButtonState
import com.tanah.daily929.dev.shell.automationResourceId

/** Parasha title and its unit-level actions. */
@Composable
internal fun ParashaTitleAndJumpRow(
    heading: String,
    torahRangeLabel: String,
    hasHaftara: Boolean,
    playback: ParashaPlaybackData,
    actions: ParashaTitleActions,
) {
    Column {
        ParashaHeadingRow(heading, torahRangeLabel, hasHaftara, actions.onJumpTorah, actions.onJumpHaftara)
        ParashaUnitActionsRow(playback, actions.onWeeklyParasha, actions.onPlayUnit)
    }
}

/** Torah/Haftarah jumps, weekly target, and unit playback actions. */
internal class ParashaTitleActions(
    val onJumpTorah: () -> Unit,
    val onJumpHaftara: () -> Unit,
    val onWeeklyParasha: () -> Unit,
    val onPlayUnit: () -> Unit,
)

@Composable
private fun ParashaHeadingRow(
    heading: String,
    torahRangeLabel: String,
    hasHaftara: Boolean,
    onJumpTorah: () -> Unit,
    onJumpHaftara: () -> Unit,
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = "$COPY_PARASHA_PREFIX$heading",
                style = MaterialTheme.typography.headlineSmall,
                color = MaterialTheme.colorScheme.onBackground,
                modifier = Modifier.semantics { heading() },
            )
            if (torahRangeLabel.isNotEmpty()) {
                Text(
                    text = torahRangeLabel,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        if (hasHaftara) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                OutlinedButton(
                    onClick = onJumpTorah,
                    modifier = Modifier.heightIn(min = MIN_TOUCH_TARGET_DP.dp),
                ) {
                    Text(COPY_TORAH)
                }
                OutlinedButton(
                    onClick = onJumpHaftara,
                    modifier = Modifier
                        .heightIn(min = MIN_TOUCH_TARGET_DP.dp)
                        .automationResourceId("ParashaJumpHaftaraButton", COPY_HAFTARA),
                ) {
                    Text(COPY_HAFTARA)
                }
            }
        }
    }
}

@Composable
private fun ParashaUnitActionsRow(
    playback: ParashaPlaybackData,
    onWeeklyParasha: () -> Unit,
    onPlayUnit: () -> Unit,
) {
    Row(
        modifier = Modifier.horizontalScroll(rememberScrollState()).padding(top = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        OutlinedButton(
            onClick = onWeeklyParasha,
            modifier = Modifier.heightIn(min = MIN_TOUCH_TARGET_DP.dp)
                .automationResourceId("WeeklyParashaButton", COPY_WEEKLY_PARASHA),
        ) {
            Text(COPY_WEEKLY_PARASHA)
        }
        if (playback.visible) {
            DivisionPlaybackButton(
                automationId = "ParashaPlayUnitButton",
                state = DivisionPlaybackButtonState(
                    playback.active,
                    playback.playing,
                    playback.loading,
                    playback.enabled,
                ),
                onClick = onPlayUnit,
            )
        }
    }
}

private const val COPY_TORAH = "תורה"
private const val COPY_HAFTARA = "הפטרה"
private const val COPY_WEEKLY_PARASHA = "פרשת השבוע"
