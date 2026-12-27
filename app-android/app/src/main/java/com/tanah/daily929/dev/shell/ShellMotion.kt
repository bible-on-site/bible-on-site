package com.tanah.daily929.dev.shell

import android.content.Context
import android.provider.Settings

/** Whether system animator animations are enabled (false when ANIMATOR_DURATION_SCALE == 0). */
internal fun areSystemAnimationsEnabled(context: Context): Boolean =
    ShellMotion.animationsEnabled(
        Settings.Global.getFloat(
            context.contentResolver,
            Settings.Global.ANIMATOR_DURATION_SCALE,
            1f,
        ),
    )

/** Pure interaction-motion decisions shared by the shell surfaces. */
internal object ShellMotion {
    /** Width below Material's medium window-size breakpoint, where the picker is a sheet. */
    const val COMPACT_WIDTH_LIMIT_DP = 600f

    /** Height below which transient picker surfaces must use nearly all available space. */
    const val SHORT_WINDOW_HEIGHT_LIMIT_DP = 360f

    /** Whether motion animations should run for the given system animator duration scale. */
    fun animationsEnabled(animatorDurationScale: Float): Boolean = animatorDurationScale > 0f

    /** Compact windows use the modal bottom sheet; medium and expanded windows use a dialog. */
    fun useBottomSheet(widthDp: Float): Boolean = widthDp < COMPACT_WIDTH_LIMIT_DP

    /** Short split-screen windows cannot afford the picker's normal breathing room. */
    fun useFullHeightPicker(heightDp: Float): Boolean = heightDp < SHORT_WINDOW_HEIGHT_LIMIT_DP

    /** Width of the centered picker dialog, capped at Material's expanded-dialog width. */
    fun pickerDialogWidthDp(windowWidthDp: Float): Float =
        minOf(windowWidthDp * PICKER_DIALOG_WIDTH_RATIO, PICKER_DIALOG_MAX_WIDTH_DP)

    /** Height of the centered picker dialog; short windows use the full surface height. */
    fun pickerDialogHeightDp(windowHeightDp: Float): Float =
        windowHeightDp * if (useFullHeightPicker(windowHeightDp)) 1f else PICKER_DIALOG_HEIGHT_RATIO

    /** Boundary arrows shrink in very short columns so they cannot consume every row. */
    fun pickerArrowHeightDp(columnHeightDp: Float): Float =
        if (columnHeightDp < COMPACT_COLUMN_HEIGHT_LIMIT_DP) COMPACT_ARROW_HEIGHT_DP else ARROW_HEIGHT_DP

    /** The current surface's predictive-back scale, clamped at the gesture boundaries. */
    fun predictiveScale(progress: Float): Float =
        1f - progress.coerceIn(0f, 1f) * PREDICTIVE_SCALE_DEPTH

    /** The current surface's predictive-back parallax translation in pixels. */
    fun predictiveTranslationPx(progress: Float, edgeDirection: Float, maxTranslationPx: Float): Float =
        progress.coerceIn(0f, 1f) * edgeDirection.coerceIn(-1f, 1f) * maxTranslationPx

    /** Maps a predictive-back swipe edge to the surface's horizontal drift direction. */
    fun predictiveEdgeDirection(swipeEdge: Int): Float = when (swipeEdge) {
        EDGE_LEFT -> DRIFT_RIGHT
        EDGE_RIGHT -> DRIFT_LEFT
        else -> DRIFT_NONE
    }

    // BackEvent's edge constants stay primitive so this shared object loads before API 34.
    private const val EDGE_LEFT = 0
    private const val EDGE_RIGHT = 1
    private const val DRIFT_LEFT = -1f
    private const val DRIFT_NONE = 0f
    private const val DRIFT_RIGHT = 1f
    private const val PREDICTIVE_SCALE_DEPTH = 0.08f
    private const val ARROW_HEIGHT_DP = 22f
    private const val COMPACT_ARROW_HEIGHT_DP = 4f
    private const val COMPACT_COLUMN_HEIGHT_LIMIT_DP = 96f
    private const val PICKER_DIALOG_WIDTH_RATIO = 0.92f
    private const val PICKER_DIALOG_HEIGHT_RATIO = 0.75f
    private const val PICKER_DIALOG_MAX_WIDTH_DP = 560f
}
