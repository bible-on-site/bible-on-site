package com.tanah.daily929.dev.shell.home

import android.content.Context
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.view.Gravity
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.shell.ShellColors
import com.tanah.daily929.dev.shell.ShellCopy
import com.tanah.daily929.dev.shell.ShellDimensions

private const val WORDMARK_SIZE_SP = 22f
private const val PREFERENCES_SIZE_SP = 13f
private const val SEARCH_SIZE_SP = 15f
private const val HERO_SIZE_SP = 34f
private const val HERO_LABEL_SIZE_SP = 14f
private const val SEARCH_HEIGHT_DP = 46f
private const val SEARCH_CORNER_DP = 23f
private const val SEARCH_PADDING_DP = 18f
private const val SECTION_MARGIN_DP = 18f
private const val HERO_TOP_MARGIN_DP = 22f
private const val PREFERENCES_PADDING_DP = 12f

/**
 * The home header band: the על הפרק wordmark and preferences affordance, the
 * tappable global-search fake field that pushes the search host, and the hero
 * tagline. The search field is intentionally not editable — a single tap is
 * the whole contract, it never filters in place.
 */
internal object HomeHeaderSection {

    /** Builds the header column; [onPreferences] and [onSearch] carry the affordance taps. */
    fun create(context: Context, onPreferences: () -> Unit, onSearch: () -> Unit): View {
        val column = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
        }
        column.addView(wordmarkRow(context, onPreferences))
        column.addView(searchField(context, onSearch), topMargin(context, SECTION_MARGIN_DP))
        column.addView(hero(context), topMargin(context, HERO_TOP_MARGIN_DP))
        return column
    }

    private fun wordmarkRow(context: Context, onPreferences: () -> Unit): View {
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
        }
        val wordmark = TextView(context).apply {
            text = ShellCopy.WORDMARK
            textSize = WORDMARK_SIZE_SP
            setTextColor(ShellColors.TERTIARY_INK)
            setTypeface(typeface, Typeface.BOLD)
        }
        val spacer = View(context)
        val preferences = TextView(context).apply {
            text = ShellCopy.PREFERENCES
            id = R.id.HomePreferences
            contentDescription = ShellCopy.PREFERENCES
            textSize = PREFERENCES_SIZE_SP
            setTextColor(ShellColors.PRIMARY)
            val pad = ShellDimensions.dp(context, PREFERENCES_PADDING_DP)
            setPadding(pad, pad / 2, pad, pad / 2)
            setOnClickListener { onPreferences() }
        }
        row.addView(wordmark)
        row.addView(spacer, LinearLayout.LayoutParams(0, 0, 1f))
        row.addView(preferences)
        return row
    }

    private fun searchField(context: Context, onSearch: () -> Unit): View = TextView(context).apply {
        text = ShellCopy.SEARCH_PLACEHOLDER
        id = R.id.HomeGlobalSearch
        contentDescription = ShellCopy.SEARCH_PLACEHOLDER
        textSize = SEARCH_SIZE_SP
        setTextColor(ShellColors.MUTED_INK)
        gravity = Gravity.CENTER_VERTICAL
        background = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = ShellDimensions.dpFloat(context, SEARCH_CORNER_DP)
            setColor(ShellColors.SECONDARY_SURFACE)
        }
        val pad = ShellDimensions.dp(context, SEARCH_PADDING_DP)
        setPadding(pad, 0, pad, 0)
        isFocusable = true
        setOnClickListener { onSearch() }
        layoutParams = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            ShellDimensions.dp(context, SEARCH_HEIGHT_DP),
        )
    }

    private fun hero(context: Context): View {
        val column = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
        }
        val label = TextView(context).apply {
            text = ShellCopy.HERO_TODAY
            textSize = HERO_LABEL_SIZE_SP
            setTextColor(ShellColors.PRIMARY)
        }
        val lineOne = heroLine(context, ShellCopy.HERO_LINE_ONE)
        val lineTwo = heroLine(context, ShellCopy.HERO_LINE_TWO)
        column.addView(label)
        column.addView(lineOne)
        column.addView(lineTwo)
        return column
    }

    private fun heroLine(context: Context, text: String): TextView = TextView(context).apply {
        this.text = text
        textSize = HERO_SIZE_SP
        setTextColor(ShellColors.TERTIARY_INK)
        setTypeface(typeface, Typeface.BOLD)
    }

    private fun topMargin(context: Context, dp: Float): LinearLayout.LayoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
    ).apply { topMargin = ShellDimensions.dp(context, dp) }
}
