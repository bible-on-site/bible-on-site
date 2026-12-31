package com.tanah.daily929.dev.shell.preferences

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.reader.perushim.PerushimNotesAvailability
import com.tanah.daily929.dev.shell.HingeClearAlertContent
import com.tanah.daily929.dev.shell.HingeClearAlertDialog
import com.tanah.daily929.dev.shell.automationResourceId

// The perushim (commentary) content-pack card: status copy, download/cancel
// actions, and the destructive removal confirmation.

@Composable
internal fun PackCard(interaction: PerushimPackInteraction) {
    PreferenceCard(COPY_SECTION_TITLE) {
        Text(
            text = COPY_PACK_TITLE,
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurface,
        )
        Text(
            text = packStatusCopy(interaction),
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        PackActions(interaction)
    }
}

@Composable
private fun PackActions(interaction: PerushimPackInteraction) {
    val installed = interaction.availability == PerushimNotesAvailability.AVAILABLE
    if (interaction.downloading) {
        DownloadingColumn(interaction)
    } else {
        if (!installed) {
            Button(
                onClick = interaction::startDownload,
                modifier = Modifier
                    .fillMaxWidth()
                    .automationResourceId("DownloadPerushimButton", COPY_DOWNLOAD),
            ) {
                Text(COPY_DOWNLOAD)
            }
        }
        if (installed) {
            OutlinedButton(
                onClick = interaction::requestRemoval,
                modifier = Modifier
                    .fillMaxWidth()
                    .automationResourceId("RemovePerushimButton", COPY_REMOVE),
            ) {
                Text(COPY_REMOVE, color = MaterialTheme.colorScheme.error)
            }
        }
    }
}

@Composable
private fun DownloadingColumn(interaction: PerushimPackInteraction) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = COPY_DOWNLOADING,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.weight(1f),
            )
            CircularProgressIndicator(modifier = Modifier.height(20.dp))
        }
        LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
        OutlinedButton(
            onClick = interaction::cancelDownload,
            modifier = Modifier
                .fillMaxWidth()
                .automationResourceId("CancelPerushimDownloadButton", COPY_CANCEL_DOWNLOAD),
        ) {
            Text(COPY_CANCEL_DOWNLOAD)
        }
    }
}

@Composable
internal fun RemovalConfirmationDialog(interaction: PerushimPackInteraction) {
    HingeClearAlertDialog(
        onDismissRequest = interaction::dismissRemoval,
        content = HingeClearAlertContent(
            title = { Text(COPY_REMOVE) },
            text = { Text(COPY_REMOVE_CONFIRM) },
            confirmButton = {
                TextButton(onClick = interaction::confirmRemoval) {
                    Text(COPY_REMOVE_CONFIRM_ACTION, color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = interaction::dismissRemoval) {
                    Text(COPY_CANCEL)
                }
            },
        ),
    )
}

private fun packStatusCopy(interaction: PerushimPackInteraction): String = when {
    interaction.downloading -> COPY_DOWNLOADING
    interaction.availability == PerushimNotesAvailability.AVAILABLE -> COPY_INSTALLED
    else -> COPY_NOT_INSTALLED
}

private const val COPY_PACK_TITLE = "חבילת הפירושים (רש\"י, תרגום ועוד)"
private const val COPY_NOT_INSTALLED = "חבילת הפירושים לא הותקנה. הורידו כדי להפעיל פירושים."
private const val COPY_INSTALLED = "חבילת הפירושים מותקנת ✓"
private const val COPY_DOWNLOADING = "מוריד…"
private const val COPY_DOWNLOAD = "הורדת חבילת הפירושים"
private const val COPY_CANCEL_DOWNLOAD = "ביטול ההורדה"
private const val COPY_REMOVE = "הסרת חבילת הפירושים"
private const val COPY_REMOVE_CONFIRM = "הפירושים יוסרו מהמכשיר. ניתן להתקין את החבילה שוב בכל עת."
private const val COPY_REMOVE_CONFIRM_ACTION = "הסרה"
private const val COPY_CANCEL = "ביטול"
private const val COPY_SECTION_TITLE = "פירושים"
