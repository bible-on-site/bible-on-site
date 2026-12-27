package com.tanah.daily929.dev

import android.app.Activity
import android.app.Instrumentation
import android.graphics.drawable.ColorDrawable
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.TextView
import com.tanah.daily929.dev.reader.ui.ReaderTheme

/** Observable colors of every gallery-owned chrome element. */
internal data class PerekIllustrationGalleryColors(
    val captionInk: Int,
    val positionInk: Int,
    val previousInk: Int?,
    val nextInk: Int?,
    val fallbackInk: Int,
    val frameBackground: Int?,
) {
    /** Whether the probe exactly matches the reader palette for [dark] and the gallery frame ink. */
    fun matches(dark: Boolean, frame: Int): Boolean {
        val ink = ReaderTheme.secondaryInk(dark)
        return captionInk == ink &&
            positionInk == ink &&
            previousInk == ink &&
            nextInk == ink &&
            fallbackInk == ink &&
            frameBackground == frame
    }
}

/** Reads gallery colors beneath [root], which may be the gallery itself or any ancestor. */
internal fun probePerekIllustrationGalleryColors(root: View): PerekIllustrationGalleryColors {
    val gallery = checkNotNull(root.findViewById<ViewGroup>(R.id.PerekIllustrationsCarousel))
    val caption = checkNotNull(gallery.findViewById<TextView>(R.id.PerekIllustrationCaption))
    val position = checkNotNull(gallery.findViewById<TextView>(R.id.PerekIllustrationPosition))
    val previous = checkNotNull(gallery.findViewById<ImageButton>(R.id.PreviousIllustrationButton))
    val next = checkNotNull(gallery.findViewById<ImageButton>(R.id.NextIllustrationButton))
    val frame = gallery.getChildAt(0) as FrameLayout
    val fallback = (0 until frame.childCount).asSequence()
        .map(frame::getChildAt)
        .filterIsInstance<TextView>()
        .single()
    return PerekIllustrationGalleryColors(
        captionInk = caption.currentTextColor,
        positionInk = position.currentTextColor,
        previousInk = previous.imageTintList?.defaultColor,
        nextInk = next.imageTintList?.defaultColor,
        fallbackInk = fallback.currentTextColor,
        frameBackground = (frame.background as? ColorDrawable)?.color,
    )
}

/** Waits until the live activity's gallery exactly matches the requested reader palette. */
internal fun awaitPerekIllustrationGalleryPalette(
    instrumentation: Instrumentation,
    activity: Activity,
    dark: Boolean,
    frame: Int,
    timeoutMs: Long,
) {
    val deadline = SystemClock.uptimeMillis() + timeoutMs
    var latest: PerekIllustrationGalleryColors? = null
    while (SystemClock.uptimeMillis() < deadline) {
        latest = probePerekIllustrationGalleryColorsOnMain(instrumentation, activity)
        if (latest.matches(dark, frame)) return
        SystemClock.sleep(PALETTE_POLL_MS)
    }
    throw AssertionError("gallery palette never became dark=$dark; latest=$latest")
}

private fun probePerekIllustrationGalleryColorsOnMain(
    instrumentation: Instrumentation,
    activity: Activity,
): PerekIllustrationGalleryColors {
    var colors: PerekIllustrationGalleryColors? = null
    instrumentation.runOnMainSync {
        colors = probePerekIllustrationGalleryColors(activity.window.decorView)
    }
    return checkNotNull(colors)
}

private const val PALETTE_POLL_MS = 50L
