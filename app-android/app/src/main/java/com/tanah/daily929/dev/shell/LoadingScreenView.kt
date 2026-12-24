package com.tanah.daily929.dev.shell

import android.content.Context
import android.graphics.Typeface
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView

private const val TITLE_SIZE_SP = 30f
private const val SUBTITLE_SIZE_SP = 17f
private const val PROGRESS_SIZE_SP = 15f
private const val PROGRESS_TOP_MARGIN_DP = 48f
private const val SUBTITLE_TOP_MARGIN_DP = 6f

/**
 * The cold-start loading surface — the brand-primary full-bleed screen the
 * reference shows while local startup reads finish. It is deliberately
 * static: it never gates on the network, so it is never a spinner that can
 * hang — startup always swaps away from it.
 */
internal object LoadingScreenView {

    /** Builds the loading surface rooted at a vertical centered layout. */
    fun create(context: Context): View {
        val root = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(ShellColors.PRIMARY)
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            textDirection = View.TEXT_DIRECTION_RTL
        }
        root.addView(label(context, ShellCopy.LOADING_TITLE, TITLE_SIZE_SP, bold = true))
        root.addView(
            label(context, ShellCopy.LOADING_SUBTITLE, SUBTITLE_SIZE_SP),
            margins(context, SUBTITLE_TOP_MARGIN_DP),
        )
        root.addView(
            label(context, ShellCopy.LOADING_PROGRESS, PROGRESS_SIZE_SP),
            margins(context, PROGRESS_TOP_MARGIN_DP),
        )
        return root
    }

    private fun margins(context: Context, topMarginDp: Float): LinearLayout.LayoutParams =
        LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply { topMargin = ShellDimensions.dp(context, topMarginDp) }

    private fun label(context: Context, text: String, sizeSp: Float, bold: Boolean = false): TextView =
        TextView(context).apply {
            this.text = text
            setTextColor(ShellColors.ON_PRIMARY)
            textSize = sizeSp
            if (bold) {
                setTypeface(typeface, Typeface.BOLD)
            }
            textDirection = View.TEXT_DIRECTION_RTL
        }
}
