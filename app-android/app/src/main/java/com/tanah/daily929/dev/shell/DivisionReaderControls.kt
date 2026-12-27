package com.tanah.daily929.dev.shell

import android.content.ClipData
import android.content.ClipboardManager
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

internal val DivisionReaderTouchHeight = 48.dp
private val swipeThreshold = 48.dp
private const val PICKER_WEIGHT = 1.5f

internal enum class DivisionStep(val offset: Int) {
    PREVIOUS(-1),
    NEXT(1),
}

internal fun rtlDivisionStep(displacement: Float, threshold: Float): DivisionStep? = when {
    displacement >= threshold -> DivisionStep.NEXT
    displacement <= -threshold -> DivisionStep.PREVIOUS
    else -> null
}

internal fun <T> List<T>.divisionNeighbor(index: Int, step: DivisionStep): T? =
    if (index in indices) getOrNull(index + step.offset) else null

@Composable
internal fun Modifier.divisionReaderSwipe(actions: DivisionReaderActions): Modifier {
    val current by rememberUpdatedState(actions)
    return pointerInput(Unit) {
        var displacement = 0f
        detectHorizontalDragGestures(
            onDragStart = { displacement = 0f },
            onDragEnd = {
                when (rtlDivisionStep(displacement, swipeThreshold.toPx())) {
                    DivisionStep.PREVIOUS -> current.previous?.invoke()
                    DivisionStep.NEXT -> current.next?.invoke()
                    null -> Unit
                }
            },
        ) { _, delta -> displacement += delta }
    }
}

internal data class DivisionReaderActions(val previous: (() -> Unit)?, val next: (() -> Unit)?)

internal data class DivisionReaderControl(val label: String, val id: String)

internal data class DivisionReaderLabels(val previous: DivisionReaderControl, val next: DivisionReaderControl)

@Composable
internal fun DivisionReaderControls(
    labels: DivisionReaderLabels,
    actions: DivisionReaderActions,
    picker: DivisionReaderControl? = null,
    onShowPicker: (() -> Unit)? = null,
) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        DivisionControl(labels.previous, Modifier.weight(1f), actions.previous)
        if (picker != null) DivisionControl(picker, Modifier.weight(PICKER_WEIGHT), onShowPicker)
        DivisionControl(labels.next, Modifier.weight(1f), actions.next)
    }
}

@Composable
private fun DivisionControl(control: DivisionReaderControl, modifier: Modifier, onClick: (() -> Unit)?) {
    OutlinedButton(
        onClick = { onClick?.invoke() },
        enabled = onClick != null,
        modifier = modifier.heightIn(min = DivisionReaderTouchHeight).automationResourceId(control.id),
        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 8.dp),
    ) {
        Text(control.label, textAlign = TextAlign.Center)
    }
}

@Composable
internal fun DivisionVerseActions(text: String) {
    val clipboard = LocalContext.current.getSystemService(ClipboardManager::class.java)
    TextButton(
        onClick = { clipboard?.setPrimaryClip(ClipData.newPlainText("פסוק", text)) },
        modifier = Modifier.automationResourceId("DivisionCopyPasuk"),
    ) {
        Text("העתקה")
    }
}
