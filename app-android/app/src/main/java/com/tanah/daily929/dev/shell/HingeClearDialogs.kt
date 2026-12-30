package com.tanah.daily929.dev.shell

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.waitForUpOrCancellation
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.AlertDialog
import androidx.compose.runtime.Composable
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.layout
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties

/** Retains Material's alert content, styling and semantics inside the clear pane. */
@Composable
internal fun HingeClearAlertDialog(
    onDismissRequest: () -> Unit,
    content: HingeClearAlertContent,
    modifier: Modifier = Modifier,
    properties: DialogProperties = DialogProperties(),
) {
    WithHingeClearDialog(onDismissRequest, properties) { placement, windowProperties ->
        AlertDialog(
            onDismissRequest = onDismissRequest,
            confirmButton = {
                if (windowProperties.dismissOnBackPress) DismissDialogOnEscape(onDismissRequest)
                content.confirmButton()
            },
            modifier = placement.then(modifier),
            dismissButton = content.dismissButton,
            title = content.title,
            text = content.text,
            properties = windowProperties,
        )
    }
}

/** Centers a custom dialog inside the clear pane when an obstructing hinge is present. */
@Composable
internal fun HingeClearDialog(
    onDismissRequest: () -> Unit,
    properties: DialogProperties = DialogProperties(),
    content: @Composable () -> Unit,
) {
    WithHingeClearDialog(onDismissRequest, properties) { placement, windowProperties ->
        Dialog(onDismissRequest, windowProperties) {
            if (windowProperties.dismissOnBackPress) DismissDialogOnEscape(onDismissRequest)
            val width = if (properties.usePlatformDefaultWidth && !windowProperties.usePlatformDefaultWidth) {
                Modifier.widthIn(max = 560.dp)
            } else {
                Modifier
            }
            Box(placement.then(width), propagateMinConstraints = true) { content() }
        }
    }
}

@Composable
private fun WithHingeClearDialog(
    onDismissRequest: () -> Unit,
    properties: DialogProperties,
    content: @Composable (Modifier, DialogProperties) -> Unit,
) {
    val window = LocalShellWindowMetrics.current
    if (window == null || !window.hasObstructingHinge) {
        content(Modifier, properties)
        return
    }
    val placement = Modifier.hingeDialogPlacement(window, properties.dismissOnClickOutside, onDismissRequest)
    content(
        placement,
        DialogProperties(
            dismissOnBackPress = properties.dismissOnBackPress,
            dismissOnClickOutside = false,
            securePolicy = properties.securePolicy,
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false,
        ),
    )
}

private fun Modifier.hingeDialogPlacement(
    window: ShellWindowMetrics,
    dismissOnClickOutside: Boolean,
    onDismissRequest: () -> Unit,
): Modifier = composed {
    val safeDrawing = WindowInsets.safeDrawing
    val cardBounds = remember { mutableStateOf(Rect.Zero) }
    val dismiss = rememberUpdatedState(onDismissRequest)
    val outsideTaps = if (dismissOnClickOutside) {
        Modifier.pointerInput(Unit) {
            awaitEachGesture {
                val down = awaitFirstDown()
                val bounds = cardBounds.value
                if (!bounds.isEmpty && !bounds.contains(down.position)) {
                    down.consume()
                    val up = waitForUpOrCancellation()
                    if (up != null && !cardBounds.value.contains(up.position)) {
                        up.consume()
                        dismiss.value()
                    }
                }
            }
        }
    } else {
        Modifier
    }
    fillMaxSize().then(outsideTaps).layout { measurable, constraints ->
        val safeLeft = safeDrawing.getLeft(this, layoutDirection)
        val safeTop = safeDrawing.getTop(this)
        val safeRight = safeDrawing.getRight(this, layoutDirection)
        val safeBottom = safeDrawing.getBottom(this)
        val safeWindow = ShellAdaptive.windowInsideInsets(
            window.copy(widthDp = constraints.maxWidth.toDp().value, heightDp = constraints.maxHeight.toDp().value),
            safeLeft.toDp().value,
            safeTop.toDp().value,
            safeRight.toDp().value,
            safeBottom.toDp().value,
        )
        val hinge = ReaderAdaptivePlanner.singlePaneHingeInsets(safeWindow)
        val left = safeLeft + hinge.leftDp.dp.roundToPx()
        val top = safeTop + hinge.topDp.dp.roundToPx()
        val width = (constraints.maxWidth - left - safeRight - hinge.rightDp.dp.roundToPx()).coerceAtLeast(0)
        val height = (constraints.maxHeight - top - safeBottom - hinge.bottomDp.dp.roundToPx()).coerceAtLeast(0)
        val card = measurable.measure(Constraints(maxWidth = width, maxHeight = height))
        val x = left + (width - card.width) / 2
        val y = top + (height - card.height) / 2
        layout(constraints.maxWidth, constraints.maxHeight) {
            card.place(x, y)
            cardBounds.value = Rect(x.toFloat(), y.toFloat(), (x + card.width).toFloat(), (y + card.height).toFloat())
        }
    }
}
