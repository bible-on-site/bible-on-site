package com.tanah.daily929.dev.shell.parasha

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.util.Log
import android.widget.Toast
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.parasha.ParashaDisplayRow
import com.tanah.daily929.dev.parasha.ParashaUnit
import com.tanah.daily929.dev.reader.model.ShareCopyComposition
import com.tanah.daily929.dev.shell.automationResourceId

/** The copy and share bar, shown while pesukim of the loaded [unit] are selected. */
@Composable
internal fun ParashaSelectionSlot(
    unit: ParashaUnit,
    data: ParashaReaderData,
    display: ParashaDisplay,
    modifier: Modifier = Modifier,
) {
    val selection = display.selection
    if (selection.isActive && !data.rowsLoading) {
        ParashaSelectionBar(
            count = selection.count,
            content = { parashaShareContent(unit, data.rows, display) },
            onClear = selection::clear,
            modifier = modifier,
        )
    }
}

private fun parashaShareContent(
    unit: ParashaUnit,
    rows: List<ParashaDisplayRow>,
    display: ParashaDisplay,
): ParashaShareContent {
    val title = "פרשת ${unit.heading}"
    return ParashaShareContent(
        title = title,
        text = parashaSelectionText(title, display.selection.selectedRows(rows), display.inputs) {
            display.perekCatalog?.perekSource(it).orEmpty()
        },
        url = parashaSelectionUrl(unit.slug, display.selection.anchorRow(rows)),
    )
}

@Composable
private fun ParashaSelectionBar(
    count: Int,
    content: () -> ParashaShareContent,
    onClear: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    Surface(
        color = MaterialTheme.colorScheme.primaryContainer,
        modifier = modifier.fillMaxWidth().automationResourceId("ParashaSelectionBar"),
    ) {
        Row(Modifier.padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            SelectionAction("ביטול", "ParashaSelectionClearButton", onClear)
            Text(
                text = "$count נבחרו",
                style = MaterialTheme.typography.titleSmall,
                modifier = Modifier.weight(1f).automationResourceId("ParashaSelectionCount"),
            )
            SelectionAction("העתק", "ParashaSelectionCopyButton") {
                copy(context, content().text)
                onClear()
            }
            SelectionAction("שתף", "ParashaSelectionShareButton") { share(context, content()) }
        }
    }
}

@Composable
private fun SelectionAction(label: String, id: String, onClick: () -> Unit) {
    TextButton(onClick = onClick, modifier = Modifier.heightIn(min = 48.dp).automationResourceId(id)) {
        Text(label)
    }
}

private fun copy(context: Context, text: String) {
    val clipboard = context.getSystemService(ClipboardManager::class.java) ?: return
    clipboard.setPrimaryClip(ClipData.newPlainText("תנך", text))
    Toast.makeText(context, "הועתק", Toast.LENGTH_SHORT).show()
}

private fun share(context: Context, content: ParashaShareContent) {
    val send = Intent(Intent.ACTION_SEND).setType("text/plain")
        .putExtra(Intent.EXTRA_TEXT, ShareCopyComposition.appendToSharedText(content.text, content.url))
    try {
        context.startActivity(Intent.createChooser(send, content.title))
    } catch (_: ActivityNotFoundException) {
        Log.w("ParashaShare", "No share activity")
    }
}
