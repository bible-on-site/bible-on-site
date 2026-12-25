package com.tanah.daily929.dev.reader.ui.perushim

import android.content.Context
import android.view.Gravity
import android.view.View
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.TextView
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.reader.perushim.Perush

/** Creates the sheet's perush rows, keeping row layout concerns out of gesture/state logic. */
internal class PerushimSheetRowFactory(
    private val context: Context,
) {
    /** Builds one tappable checkbox/name/badge row. */
    fun create(
        perush: Perush,
        checked: Boolean,
        enabled: Boolean,
        onToggle: (Int) -> Unit,
    ): View {
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            isEnabled = enabled
            alpha = if (enabled) 1f else DISABLED_ALPHA
            setPadding(dp(4f), dp(2f), dp(4f), dp(2f))
            setOnClickListener { if (enabled) onToggle(perush.id) }
        }
        val checkBox = CheckBox(context).apply {
            id = R.id.PerushCheckBox
            isChecked = checked
            isClickable = false
            isFocusable = false
        }
        row.addView(checkBox)
        row.addView(createTextColumn(perush), LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f))
        return row
    }

    private fun createTextColumn(perush: Perush): View {
        val column = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
        }
        val name = TextView(context).apply {
            text = perush.name
            textSize = NAME_SIZE_SP
            setTextColor(BODY_INK)
            textDirection = View.TEXT_DIRECTION_RTL
        }
        column.addView(name)
        val badgeText = perush.readingTimeBadge
        if (!badgeText.isNullOrEmpty()) {
            column.addView(TextView(context).apply {
                id = R.id.PerushReadingTimeBadge
                text = badgeText
                textSize = BADGE_SIZE_SP
                setTextColor(BADGE_INK)
                textDirection = View.TEXT_DIRECTION_RTL
            })
        }
        return column
    }

    private fun dp(value: Float): Int =
        (value * context.resources.displayMetrics.density).toInt()

    private companion object {
        private const val DISABLED_ALPHA = 0.4f
        private const val NAME_SIZE_SP = 16f
        private const val BADGE_SIZE_SP = 11f
        private const val BODY_INK = 0xFF242424.toInt()
        private const val BADGE_INK = 0xFF52647C.toInt()
    }
}
