package com.tanah.daily929.dev.shell.preferences

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.shell.HingeClearAlertContent
import com.tanah.daily929.dev.shell.HingeClearAlertDialog
import com.tanah.daily929.dev.shell.automationResourceId

/** The קריינות pack management in the content-packs category. */
@Composable
internal fun RecitationPreferencesSection(interaction: RecitationPackInteraction, catalog: PerekCatalog?) {
    PreferenceCard("קריינות") {
        InstalledRecordings(interaction, catalog)
    }
}

@Composable
private fun InstalledRecordings(interaction: RecitationPackInteraction, catalog: PerekCatalog?) {
    // Reading the revision and active lifecycle state recomposes the rows after disk changes.
    val revision = interaction.revision
    val activeBookId = interaction.activeBookId
    val downloading = interaction.downloading
    val seferNames = remember(catalog) {
        catalog?.perakim?.values
            ?.distinctBy { it.seferId }
            ?.associate { it.seferId to it.seferName }
            .orEmpty()
    }
    val summary = remember(revision) { interaction.installSummary() }
    val rows = remember(revision, activeBookId, downloading, seferNames) {
        interaction.rows { seferId -> seferNames[seferId] }
    }

    Text(
        text = summary,
        style = MaterialTheme.typography.bodyLarge,
        fontWeight = FontWeight.Bold,
        modifier = Modifier.automationResourceId("RecitationSummaryState", summary),
    )
    Text(
        text = "הורידו הקלטות לספרים שתבחרו או לכל תנ\"ך לשימוש ללא אינטרנט. חבילות ההקראה מתעדכנות יחד עם האפליקציה.",
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
    Text(
        text = interaction.message,
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.automationResourceId("RecitationPackageStatus", interaction.message),
    )

    rows.forEach { row -> RecitationBookRowView(row, interaction) }

    val progress = interaction.progress
    if (progress != null) {
        LinearProgressIndicator(
            progress = {
                if (progress.second == 0) 0f else progress.first.toFloat() / progress.second.toFloat()
            },
            modifier = Modifier.fillMaxWidth(),
        )
        PackButton("ביטול ההורדה", "RecitationCancelDownloadButton" to "ביטול ההורדה") { interaction.cancel() }
    } else if (interaction.available) {
        PackButton(
            label = "הורדת כל תנ\"ך (כ-935 MB)",
            automation = "RecitationDownloadAllButton" to "הורדת כל תנ\"ך (כ-935 MB)",
            style = PackActionStyle.PRIMARY,
            enabled = !interaction.downloading,
        ) { interaction.downloadAll() }
        PackButton(
            label = REMOVE_ALL_COPY,
            automation = "RemoveAllRecitationButton" to REMOVE_ALL_COPY,
            style = PackActionStyle.DESTRUCTIVE,
            enabled = interaction.canRemove,
        ) { interaction.requestRemoveAll() }
    }

    RecitationRemovalConfirmation(interaction)
}

@Composable
private fun RecitationBookRowView(row: RecitationBookRow, interaction: RecitationPackInteraction) {
    Column(
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(text = row.name, style = MaterialTheme.typography.bodyLarge)
            Text(
                text = row.status,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        if (row.showProgressBar) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                LinearProgressIndicator(
                    progress = { row.downloadProgress ?: 0f },
                    modifier = Modifier.weight(1f),
                )
                Text(
                    text = row.progressText,
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(start = 8.dp),
                )
            }
        }
        RecitationBookRowActions(row, interaction)
    }
}

@Composable
private fun RecitationBookRowActions(row: RecitationBookRow, interaction: RecitationPackInteraction) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.End,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (row.downloading) {
            CircularProgressIndicator(
                modifier = Modifier
                    .padding(horizontal = 8.dp)
                    .size(18.dp)
                    .automationResourceId("BookDownloadSpinner", "מוריד את הקלטות הספר"),
                strokeWidth = 2.dp,
            )
            if (row.showCancel) {
                PackButton(
                    label = "ביטול",
                    automation = "CancelBookDownloadButton" to "ביטול הורדת הקלטות ${row.name}",
                ) { interaction.cancel() }
            }
        } else {
            if (row.showDownload) {
                PackButton(
                    label = row.downloadLabel,
                    automation = "DownloadBookButton" to "הורדת הקלטות ${row.name}",
                    style = PackActionStyle.PRIMARY,
                    enabled = row.actionsEnabled,
                ) { interaction.downloadBook(row.pack.seferId) }
            }
            if (row.showRemove) {
                PackButton(
                    label = "הסרה",
                    automation = "RemoveBookButton" to "הסרת הקלטות ${row.name}",
                    style = PackActionStyle.DESTRUCTIVE,
                    enabled = row.actionsEnabled,
                ) { interaction.requestRemoveBook(row) }
            }
        }
    }
}

@Composable
private fun RecitationRemovalConfirmation(interaction: RecitationPackInteraction) {
    val request = interaction.removalRequest ?: return
    HingeClearAlertDialog(
        onDismissRequest = interaction::dismissRemoval,
        content = HingeClearAlertContent(
            confirmButton = {
                TextButton(onClick = interaction::confirmRemoval) {
                    Text("הסרה", color = MaterialTheme.colorScheme.error)
                }
            },
            dismissButton = {
                TextButton(onClick = interaction::dismissRemoval) { Text("ביטול") }
            },
            title = { Text(if (request.removesAll) REMOVE_ALL_COPY else "הסרת הקלטות") },
            text = {
                Text(
                    if (request.removesAll) {
                        "כל הקלטות הקריינות יוסרו מהמכשיר. ניתן להתקין אותן שוב בכל עת."
                    } else {
                        "ההקלטות של ספר ${request.bookName} יוסרו מהמכשיר. ניתן להתקין אותן שוב בכל עת."
                    },
                )
            },
        ),
    )
}

private const val REMOVE_ALL_COPY = "הסרת כל ההקלטות"

private enum class PackActionStyle { PRIMARY, SECONDARY, DESTRUCTIVE }

@Composable
private fun PackButton(
    label: String,
    automation: Pair<String, String>,
    style: PackActionStyle = PackActionStyle.SECONDARY,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    val modifier = Modifier
        .padding(horizontal = 4.dp, vertical = 2.dp)
        .heightIn(min = 48.dp)
        .automationResourceId(automation.first, automation.second)
    when (style) {
        PackActionStyle.PRIMARY -> Button(onClick = onClick, enabled = enabled, modifier = modifier) {
            Text(label)
        }
        PackActionStyle.DESTRUCTIVE -> OutlinedButton(
            onClick = onClick,
            enabled = enabled,
            modifier = modifier,
            colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error),
        ) {
            Text(label)
        }
        PackActionStyle.SECONDARY -> OutlinedButton(onClick = onClick, enabled = enabled, modifier = modifier) {
            Text(label)
        }
    }
}
