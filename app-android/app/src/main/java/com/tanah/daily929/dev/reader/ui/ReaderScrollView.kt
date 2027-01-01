package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.graphics.PointF
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.widget.ScrollView
import kotlin.math.abs

internal class ReaderScrollView(context: Context) : ScrollView(context) {
    private var layingOut = false
    private var programmaticScrollDepth = 0
    private val dragOrigin = PointF()
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop
    private var reportedEdgeDrag = false
    var onAnchorScroll: ((ReaderAnchorChange) -> Unit)? = null
    var onTouchStart: (() -> Unit)? = null
    var onEdgeDrag: (() -> Unit)? = null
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
                dragOrigin.set(event.x, event.y)
                reportedEdgeDrag = false
                holdScroll = false
                if (!hasFocus() && rootView.findFocus()?.onCheckIsTextEditor() != true) requestFocus()
                onTouchStart?.invoke()
            }
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> isTouchDown = false
        }
        val handled = super.dispatchTouchEvent(event)
        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
            // ScrollView interrupts an active smooth scroll on touch-down by disallowing
            // parent interception, wherever inside its child dispatch that stop is consumed.
            // The reader's vertical ownership rules already let a vertical drag return here
            // after slop, so that stop must not also veto a horizontal page turn.
            parent?.requestDisallowInterceptTouchEvent(false)
        }
        return handled
    }

    override fun onDetachedFromWindow() {
        isTouchDown = false
        super.onDetachedFromWindow()
    }

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean =
        !holdScroll && super.onInterceptTouchEvent(event)

    override fun onTouchEvent(event: MotionEvent): Boolean {
        val singlePointerMove = event.actionMasked == MotionEvent.ACTION_MOVE && event.pointerCount == 1
        if (singlePointerMove && !holdScroll && !reportedEdgeDrag) {
            val dy = event.y - dragOrigin.y
            val direction = if (dy > 0) -1 else 1
            if (abs(dy) > touchSlop && abs(dy) > abs(event.x - dragOrigin.x) && !canScrollVertically(direction)) {
                reportedEdgeDrag = true
                onEdgeDrag?.invoke()
            }
        }
        return super.onTouchEvent(event)
    }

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
