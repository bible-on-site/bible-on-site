package com.tanah.daily929.dev.shell

import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.recitation.RecitationFailure

/** One compact playback toggle for a division reading unit or section. */
@Composable
internal fun DivisionPlaybackButton(
    automationId: String,
    state: DivisionPlaybackButtonState,
    onClick: () -> Unit,
) {
    TextButton(
        onClick = onClick,
        enabled = state.enabled || state.active,
        modifier = Modifier.heightIn(min = DivisionReaderTouchHeight).automationResourceId(automationId),
    ) {
        if (state.loading) {
            CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
        } else {
            Text(
                when {
                    state.playing -> "השהיה"
                    state.active -> "המשך"
                    else -> "השמעה"
                },
            )
        }
    }
}

/** Render state of one compact division playback toggle. */
internal class DivisionPlaybackButtonState(
    val active: Boolean,
    val playing: Boolean,
    val loading: Boolean,
    val enabled: Boolean,
)

/** The division readers' shared recitation failure dialog. */
@Composable
internal fun DivisionRecitationFailureDialog(failure: RecitationFailure, onDismiss: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(onClick = onDismiss) { Text("אישור") }
        },
        title = {
            Text(
                when (failure) {
                    RecitationFailure.DOWNLOAD -> "הורדת הקראה"
                    else -> "הקראה"
                },
            )
        },
        text = {
            Text(
                when (failure) {
                    RecitationFailure.AUDIO ->
                        "לא ניתן להשמיע את ההקלטה. " +
                            "בדקו את חבילת ההקראה בהעדפות."
                    RecitationFailure.DEVICE -> "לא ניתן להשמיע את ההקלטה במכשיר זה."
                    RecitationFailure.DOWNLOAD ->
                        "לא ניתן להוריד את ההקלטה. בדקו את החיבור ונסו שוב."
                },
            )
        },
    )
}
