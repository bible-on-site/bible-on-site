package com.tanah.daily929.dev.shell

import android.content.Context
import android.util.TypedValue

/** Density conversion edge for the programmatic shell views. */
internal object ShellDimensions {
    /** Converts density-independent pixels to raw pixels for [context]. */
    fun dp(context: Context, value: Float): Int = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP,
        value,
        context.resources.displayMetrics,
    ).toInt()

    /** Converts density-independent pixels to raw pixels as a float. */
    fun dpFloat(context: Context, value: Float): Float = TypedValue.applyDimension(
        TypedValue.COMPLEX_UNIT_DIP,
        value,
        context.resources.displayMetrics,
    )
}
