package com.tanah.daily929.dev.reader.ui

import android.util.TypedValue
import android.view.View

/** Converts density-independent pixels to raw pixels in this view's display metrics. */
internal fun View.dp(value: Float): Int = TypedValue.applyDimension(
    TypedValue.COMPLEX_UNIT_DIP,
    value,
    resources.displayMetrics,
).toInt()

/** Converts density-independent pixels to raw pixels as a float in this view's display metrics. */
internal fun View.dpFloat(value: Float): Float = TypedValue.applyDimension(
    TypedValue.COMPLEX_UNIT_DIP,
    value,
    resources.displayMetrics,
)
