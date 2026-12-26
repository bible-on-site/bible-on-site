package com.tanah.daily929.dev.reader.ui

import android.content.Context
import android.view.MotionEvent
import android.widget.ScrollView

internal class ReaderScrollView(context: Context) : ScrollView(context) {
    private val origin = ReaderScrollOrigin()
    private var userFling = false
    var onAnchorScroll: ((Boolean) -> Unit)? = null
    var onTouchStart: (() -> Unit)? = null

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
            userFling = false
            onTouchStart?.invoke()
        }
        val scrollGesture = event.actionMasked == MotionEvent.ACTION_MOVE || event.actionMasked == MotionEvent.ACTION_UP
        return origin.during(scrollGesture) {
            super.dispatchTouchEvent(event)
        }
    }

    override fun onGenericMotionEvent(event: MotionEvent): Boolean =
        origin.during(event.actionMasked == MotionEvent.ACTION_SCROLL) { super.onGenericMotionEvent(event) }

    override fun fling(velocityY: Int) {
        userFling = origin.userDriven
        super.fling(velocityY)
    }

    override fun computeScroll() {
        origin.during(userFling) { super.computeScroll() }
    }

    fun smoothScrollToPasuk(y: Int) {
        userFling = false
        smoothScrollTo(0, y)
    }

    override fun onScrollChanged(left: Int, top: Int, oldLeft: Int, oldTop: Int) {
        super.onScrollChanged(left, top, oldLeft, oldTop)
        if (top != oldTop) {
            onAnchorScroll?.invoke(origin.userDriven)
        }
    }
}
