package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.graphics.Canvas
import android.graphics.Paint
import android.view.View
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.ProgressBar
import androidx.core.view.accessibility.AccessibilityNodeInfoCompat

/**
 * A horizontal reading-progress hairline whose control bounds stay full-width.
 * MAUI's ProgressBar paints only its progress fraction but remains a full-width
 * accessible control at zero progress; changing the child width instead would
 * remove the migrated automation node exactly at a chapter's initial position.
 */
internal class HairlineProgressBar(context: Context) : View(context) {
    private val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG)
    private var fraction = 0f

    /** Changes the painted progress ink without painting the untraversed track. */
    fun setFillColor(color: Int) {
        if (fillPaint.color != color) {
            fillPaint.color = color
            invalidate()
        }
    }

    /** Publishes a progress fraction in the same 0..1 contract MAUI's ProgressBar binds. */
    fun setProgressFraction(value: Float) {
        val clamped = value.coerceIn(0f, 1f)
        if (clamped != fraction) {
            fraction = clamped
            invalidate()
        }
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        if (fraction <= 0f || width <= 0 || height <= 0) {
            return
        }
        val fillWidth = width * fraction
        if (layoutDirection == LAYOUT_DIRECTION_RTL) {
            canvas.drawRect(width - fillWidth, 0f, width.toFloat(), height.toFloat(), fillPaint)
        } else {
            canvas.drawRect(0f, 0f, fillWidth, height.toFloat(), fillPaint)
        }
    }

    override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
        super.onInitializeAccessibilityNodeInfo(info)
        // Native screen readers receive the same control role and bounded value
        // semantics that the migrated MAUI ProgressBar exposed.
        info.className = ProgressBar::class.java.name
        AccessibilityNodeInfoCompat.wrap(info).setRangeInfo(
            AccessibilityNodeInfoCompat.RangeInfoCompat(
                AccessibilityNodeInfoCompat.RangeInfoCompat.RANGE_TYPE_FLOAT,
                0f,
                1f,
                fraction,
            ),
        )
    }
}
