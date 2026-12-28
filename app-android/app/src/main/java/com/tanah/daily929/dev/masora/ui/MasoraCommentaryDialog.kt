package com.tanah.daily929.dev.masora.ui

import android.text.method.LinkMovementMethod
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.tanah.daily929.dev.masora.MasoraCommentary
import com.tanah.daily929.dev.masora.MasoraCommentaryResult
import com.tanah.daily929.dev.masora.MasoraPasukRow
import com.tanah.daily929.dev.reader.perushim.PerushNoteDisplay
import com.tanah.daily929.dev.reader.ui.perushim.CommentaryHtmlRenderer
import com.tanah.daily929.dev.reader.ui.perushim.PERUSH_CONTENT_BASE_SP
import com.tanah.daily929.dev.reader.ui.perushim.PERUSH_NAME_BASE_SP
import com.tanah.daily929.dev.shell.HingeClearAlertContent
import com.tanah.daily929.dev.shell.HingeClearAlertDialog
import com.tanah.daily929.dev.shell.theme.alHeperekTextView
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun MasoraCommentaryDialog(
    row: MasoraPasukRow,
    commentary: MasoraCommentary,
    fontFactor: Double,
    onLink: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    val result by produceState<MasoraCommentaryResult?>(null, row, commentary) {
        value = withContext(Dispatchers.IO) { commentary.load(row) }
    }
    HingeClearAlertDialog(
        onDismissRequest = onDismiss,
        content = HingeClearAlertContent(
            title = { Text("פירושים לפסוק") },
            text = {
                when (val loaded = result) {
                    null -> CircularProgressIndicator()
                    MasoraCommentaryResult.Empty -> Text("אין פירושים לפסוק זה")
                    MasoraCommentaryResult.Unavailable ->
                        Text("הפירושים אינם זמינים. ניתן לבדוק את חבילת הפירושים בהגדרות.")
                    is MasoraCommentaryResult.Notes -> LazyColumn(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        items(loaded.displays, key = { it.perushId }) {
                            MasoraCommentaryDisplay(it, fontFactor) { href ->
                                onDismiss()
                                onLink(href)
                            }
                        }
                    }
                }
            },
            confirmButton = { TextButton(onClick = onDismiss) { Text("סגירה") } },
        ),
    )
}

@Composable
private fun MasoraCommentaryDisplay(display: PerushNoteDisplay, fontFactor: Double, onLink: (String) -> Unit) {
    val dark = isSystemInDarkTheme()
    val ink = MaterialTheme.colorScheme.onSurfaceVariant.toArgb()
    val titleStyle = MaterialTheme.typography.titleSmall
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            text = display.perushName,
            style = titleStyle.copy(
                fontSize = (PERUSH_NAME_BASE_SP * fontFactor).toFloat().sp,
                lineHeight = titleStyle.lineHeight * fontFactor,
            ),
        )
        AndroidView(
            modifier = Modifier.fillMaxWidth(),
            factory = { context ->
                alHeperekTextView(context).apply { movementMethod = LinkMovementMethod.getInstance() }
            },
            update = { view ->
                view.setTextColor(ink)
                view.textSize = (PERUSH_CONTENT_BASE_SP * fontFactor).toFloat()
                view.text = CommentaryHtmlRenderer.render(view.context, display.displayContent, onLink, dark)
            },
        )
    }
}
