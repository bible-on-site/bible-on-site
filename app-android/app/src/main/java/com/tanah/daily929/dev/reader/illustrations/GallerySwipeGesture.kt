package com.tanah.daily929.dev.reader.illustrations

import kotlin.math.abs
import kotlin.math.max

/** Axis lock for the gallery drag; vertical drags are handed back to chapter scrolling. */
internal class GallerySwipeGesture(private val directionSlop: Float, private val stepThreshold: Float) {
    enum class Axis { UNDECIDED, HORIZONTAL, VERTICAL }

    private var startX = 0f
    private var startY = 0f
    var axis = Axis.UNDECIDED
        private set

    fun begin(x: Float, y: Float) {
        startX = x
        startY = y
        axis = Axis.UNDECIDED
    }

    fun move(x: Float, y: Float): Axis {
        if (axis == Axis.UNDECIDED) {
            val deltaX = abs(x - startX)
            val deltaY = abs(y - startY)
            if (max(deltaX, deltaY) > directionSlop) {
                axis = if (deltaX > deltaY) Axis.HORIZONTAL else Axis.VERTICAL
            }
        }
        return axis
    }

    /**
     * Hebrew-flow step of a finished drag: right-to-left advances (+1),
     * left-to-right returns (-1), vertical and short gestures give 0.
     */
    fun end(x: Float): Int {
        val step = when {
            axis != Axis.HORIZONTAL || abs(x - startX) < stepThreshold -> 0
            x < startX -> 1
            else -> -1
        }
        axis = Axis.UNDECIDED
        return step
    }
}
