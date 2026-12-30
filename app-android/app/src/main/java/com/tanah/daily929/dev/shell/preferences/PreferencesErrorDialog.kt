package com.tanah.daily929.dev.shell.preferences

import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import com.tanah.daily929.dev.shell.HingeClearAlertContent
import com.tanah.daily929.dev.shell.HingeClearAlertDialog

@Composable
internal fun ErrorDialog(message: String, onDismiss: () -> Unit) {
    HingeClearAlertDialog(
        onDismissRequest = onDismiss,
        content = HingeClearAlertContent(
            title = { Text(COPY_ERROR_TITLE) },
            text = { Text(message) },
            confirmButton = {
                TextButton(onClick = onDismiss) {
                    Text(COPY_ERROR_DISMISS)
                }
            },
        ),
    )
}


private const val COPY_ERROR_TITLE = "שגיאה"
private const val COPY_ERROR_DISMISS = "אישור"
