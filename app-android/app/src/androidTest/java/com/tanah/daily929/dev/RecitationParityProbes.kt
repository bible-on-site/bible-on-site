package com.tanah.daily929.dev

import android.app.Instrumentation
import android.graphics.Rect
import android.os.SystemClock
import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import com.tanah.daily929.dev.reader.ui.PerekPageContentView
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.recitation.AndroidRecitationPlayer
import com.tanah.daily929.dev.recitation.RecitationEngine
import com.tanah.daily929.dev.recitation.RecitationPlatform
import com.tanah.daily929.dev.recitation.RecitationState

private const val DOUBLE_TAP_GAP_MS = 80L

internal val PerekReaderSurface.engine: RecitationEngine
    get() = recitation.privateField("engine")

internal val PerekReaderSurface.playingState: RecitationState
    get() = engine.state

internal val PerekReaderSurface.pageScrollY: Int
    get() = (carousel.currentPage() as PerekPageContentView).scrollView.scrollY

internal val PerekReaderSurface.mediaPlayerSpeed: Float?
    get() {
        val player = engine.privateField<RecitationPlatform>("platform").player as AndroidRecitationPlayer
        return player.privateField<android.media.MediaPlayer?>("player")?.playbackParams?.speed
    }

/**
 * Duration of the sounding clip while playing. Reading [android.media.MediaPlayer.getDuration]
 * during preparation reports a platform error to the player's error listener, which the product
 * correctly treats as playback failure — so the probe never reads outside the playing state.
 */
internal val PerekReaderSurface.mediaPlayerDuration: Int?
    get() {
        if (engine.state != RecitationState.PLAYING) return null
        val player = engine.privateField<RecitationPlatform>("platform").player as AndroidRecitationPlayer
        return runCatching { player.privateField<android.media.MediaPlayer?>("player")?.duration }.getOrNull()
    }

@Suppress("UNCHECKED_CAST")
internal fun <T> Any.privateField(name: String): T =
    javaClass.getDeclaredField(name).also { it.isAccessible = true }.get(this) as T

internal fun Any.setPrivateField(name: String, value: Any) {
    javaClass.getDeclaredField(name).also { it.isAccessible = true }.set(this, value)
}

/** Two taps inside the platform double-tap window, which [androidx.test.uiautomator.UiDevice.click] misses. */
internal fun Instrumentation.doubleTapAt(x: Int, y: Int) {
    repeat(2) {
        val downTime = SystemClock.uptimeMillis()
        listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP).forEach { action ->
            val event = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), action, x.toFloat(), y.toFloat(), 0)
            event.source = InputDevice.SOURCE_TOUCHSCREEN
            uiAutomation.injectInputEvent(event, true)
            event.recycle()
        }
        SystemClock.sleep(DOUBLE_TAP_GAP_MS)
    }
}

internal fun PerekReaderSurface.isPasukOnScreen(pasukNum: Int): Boolean =
    carousel.currentPage()?.findViewWithTag<View>(pasukNum)?.getGlobalVisibleRect(Rect()) == true
