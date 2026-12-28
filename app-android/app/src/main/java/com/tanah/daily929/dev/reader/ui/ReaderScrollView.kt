package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.view.MotionEvent
import android.widget.ScrollView

internal class ReaderScrollView(context: Context) : ScrollView(context) {
    private var layingOut = false
    private var programmaticScrollDepth = 0
    var onAnchorScroll: ((ReaderAnchorChange) -> Unit)? = null
    var onTouchStart: (() -> Unit)? = null
    var onWheelOverflow: ((Int) -> Boolean)? = null
    var isTouchDown = false
        private set

    init {
        isFocusableInTouchMode = true
    }

    override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean {
        val step = event.readerWheelStep()
        val atEdge = step != 0 && !canScrollVertically(step)
        return super.dispatchGenericMotionEvent(event) || (atEdge && onWheelOverflow?.invoke(step) == true)
    }

    /**
     * Set while a nested horizontal control has not locked its drag axis. Scoped to this
     * view: releasing a parent-wide disallow mid-gesture makes the Compose host cancel it.
     */
    var holdScroll = false

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                isTouchDown = true
                holdScroll = false
                if (!hasFocus() && rootView.findFocus()?.onCheckIsTextEditor() != true) requestFocus()
                onTouchStart?.invoke()
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> isTouchDown = false
        }
        return super.dispatchTouchEvent(event)
    }

    override fun onDetachedFromWindow() {
        isTouchDown = false
        super.onDetachedFromWindow()
    }

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean =
        !holdScroll && super.onInterceptTouchEvent(event)

    /** Scrolls as owned chrome machinery rather than user movement, synchronously classifying the callback. */
    fun scrollProgrammaticallyTo(x: Int, y: Int) {
        programmaticScrollDepth++
        try {
            scrollTo(x, y)
        } finally {
            programmaticScrollDepth--
        }
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        duringLayout { super.onLayout(changed, l, t, r, b) }
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        duringLayout { super.onSizeChanged(w, h, oldw, oldh) }
    }

    private inline fun duringLayout(action: () -> Unit) {
        val previous = layingOut
        layingOut = true
        try {
            action()
        } finally {
            layingOut = previous
        }
    }

    override fun onScrollChanged(left: Int, top: Int, oldLeft: Int, oldTop: Int) {
        super.onScrollChanged(left, top, oldLeft, oldTop)
        if (top != oldTop) {
            val change = when {
                layingOut -> ReaderAnchorChange.LAYOUT
                programmaticScrollDepth > 0 -> ReaderAnchorChange.MEASUREMENT
                else -> ReaderAnchorChange.MOVEMENT
            }
            onAnchorScroll?.invoke(change)
        }
    }
}
