package com.tanah.daily929.dev.reader.ui

import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.composed
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput

internal fun MotionEvent.readerWheelStep(): Int = if (actionMasked == MotionEvent.ACTION_SCROLL &&
    isFromSource(InputDevice.SOURCE_MOUSE)
) {
    wheelStep(
        vertical = -getAxisValue(MotionEvent.AXIS_VSCROLL),
        horizontal = getAxisValue(MotionEvent.AXIS_HSCROLL),
        modified = !KeyEvent.metaStateHasNoModifiers(metaState) || buttonState != 0,
    )
} else {
    0
}

/** Observe the pane's edge before scrolling; turn only after its descendants had first refusal. */
internal fun Modifier.readerWheelOverflow(
    canScroll: (Int) -> Boolean,
    onOverflow: (Int) -> Boolean,
): Modifier = composed {
    val scrolls by rememberUpdatedState(canScroll)
    val overflow by rememberUpdatedState(onOverflow)
    pointerInput(Unit) {
        awaitPointerEventScope {
            while (true) {
                val event = awaitPointerEvent(PointerEventPass.Initial)
                val change = event.changes.singleOrNull()
                if (event.type == PointerEventType.Scroll && change != null) {
                    val step = event.motionEvent?.readerWheelStep() ?: 0
                    val atEdge = step != 0 && !scrolls(step)
                    awaitPointerEvent(PointerEventPass.Final)
                    if (atEdge && !change.isConsumed && overflow(step)) change.consume()
                }
            }
        }
    }
}
