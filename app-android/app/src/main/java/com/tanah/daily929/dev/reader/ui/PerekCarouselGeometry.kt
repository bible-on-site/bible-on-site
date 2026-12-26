package com.tanah.daily929.dev.reader.ui

import android.view.KeyEvent
import com.tanah.daily929.dev.links.AppLink.LAST_PEREK_ID

/**
 * Pure projection of carousel slot geometry. Positive drag offset moves all
 * content leftward; because perakim advance in Hebrew reading order on that
 * same leftward path, the next perek starts one width to the start side and
 * reaches the viewport as the offset grows.
 */
internal object PerekCarouselGeometry {

    /** The physical left edge of [perekId]'s page for the current position and drag offset. */
    fun pageLeft(position: Int, perekId: Int, width: Int, offsetX: Float): Int =
        ((perekId - position) * width - offsetX).toInt()

    fun keyboardDelta(keyCode: Int): Int = when (keyCode) {
        KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_PAGE_DOWN -> 1
        KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_PAGE_UP -> -1
        else -> 0
    }

    /** Only the first key-down starts a turn, and never during a drag. */
    fun startsKeyboardTurn(action: Int, repeatCount: Int, dragging: Boolean): Boolean =
        action == KeyEvent.ACTION_DOWN && repeatCount == 0 && !dragging

    fun turnTarget(position: Int, delta: Int): Int =
        if (position in 1..LAST_PEREK_ID) (position + delta).coerceIn(1, LAST_PEREK_ID) else position

    fun settleTarget(position: Int, delta: Int, cancelled: Boolean): Int =
        if (cancelled) position else turnTarget(position, delta)

    fun settleDurationMillis(reducedMotion: Boolean): Int = if (reducedMotion) 0 else SETTLE_DURATION_MS

    private const val SETTLE_DURATION_MS = 220
}
