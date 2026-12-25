package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.graphics.drawable.GradientDrawable
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.widget.ImageButton
import com.tanah.daily929.dev.R
import kotlin.math.abs

/**
 * The floating draggable exit-fullscreen affordance migrated from the reader.
 * Raw touch deltas drive translation so RTL layout and prior translation never
 * distort the drag; a touch that stays inside the slop remains the exit action.
 */
internal class ReaderExitFullscreenButton(context: Context) : ImageButton(context) {
    /** Invoked by a tap or by an accessibility/keyboard click. */
    var onExitRequested: (() -> Unit)? = null

    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private var touchStartRawX = 0f
    private var touchStartRawY = 0f
    private var dragStartTranslationX = 0f
    private var dragStartTranslationY = 0f
    private var dragging = false

    init {
        id = R.id.ExitFullScreenButton
        ProductionAutomation.apply(this, "ExitFullScreenButton")
        contentDescription = "יציאה ממסך מלא"
        setImageResource(R.drawable.ic_fullscreen_exit)
        scaleType = ScaleType.CENTER
        visibility = GONE
        elevation = ELEVATION_DP * resources.displayMetrics.density
        applyTheme(ReaderTheme.isDark(context))
    }

    /** Repaints the circular affordance for the active reader palette. */
    fun applyTheme(dark: Boolean) {
        background = GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(ReaderTheme.primaryInk(dark))
        }
    }

    /** Restores the docked corner position on every fullscreen entry. */
    fun resetPosition() {
        translationX = 0f
        translationY = 0f
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        val handled = when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                touchStartRawX = event.rawX
                touchStartRawY = event.rawY
                dragStartTranslationX = translationX
                dragStartTranslationY = translationY
                dragging = false
                parent?.requestDisallowInterceptTouchEvent(true)
                true
            }
            MotionEvent.ACTION_MOVE -> {
                val deltaX = event.rawX - touchStartRawX
                val deltaY = event.rawY - touchStartRawY
                if (!dragging && (abs(deltaX) > touchSlop || abs(deltaY) > touchSlop)) {
                    dragging = true
                }
                if (dragging) {
                    translationX = dragStartTranslationX + deltaX
                    translationY = dragStartTranslationY + deltaY
                }
                true
            }
            MotionEvent.ACTION_UP -> {
                val wasDragging = dragging
                dragging = false
                if (!wasDragging) {
                    performClick()
                }
                true
            }
            MotionEvent.ACTION_CANCEL -> {
                dragging = false
                true
            }
            else -> false
        }
        return handled || super.onTouchEvent(event)
    }

    override fun performClick(): Boolean {
        super.performClick()
        onExitRequested?.invoke()
        return true
    }

    private companion object {
        private const val ELEVATION_DP = 6f
    }
}
