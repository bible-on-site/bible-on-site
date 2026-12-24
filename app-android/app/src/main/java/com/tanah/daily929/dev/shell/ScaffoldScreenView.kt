package com.tanah.daily929.dev.shell

import android.content.Context
import android.graphics.Typeface
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.navigation.ShellRoute

private const val TITLE_SIZE_SP = 24f
private const val DESCRIPTION_SIZE_SP = 14f
private const val PAGE_PADDING_DP = 24f
private const val LINE_GAP_DP = 10f

/**
 * Temporary scaffold surfaces for destinations whose content arrives with
 * later slices — the same honest-scaffold discipline as the iOS shell. A
 * scaffold carries its route identity forward so restoration, automation ids,
 * and navigation behavior are real even before the destination content lands.
 * The reader scaffold additionally renders the launch-resolution channel —
 * source, target perek, anchors — proving the deep-link/restoration contract
 * end to end without pretending to render the perek.
 */
internal object ScaffoldScreenView {

    /** Builds a scaffold surface for [route]; [resolutionSummary] details the reader channel. */
    fun create(context: Context, route: ShellRoute, resolutionSummary: List<Pair<String, String>>): View {
        val column = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            val pad = ShellDimensions.dp(context, PAGE_PADDING_DP)
            setPadding(pad, pad, pad, pad)
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            textDirection = View.TEXT_DIRECTION_RTL
            setBackgroundColor(ShellColors.HOME_BACKGROUND)
        }
        column.addView(titleLabel(context, titleOf(route)))
        for ((label, value) in resolutionSummary) {
            column.addView(detailLine(context, "$label: $value"))
        }
        if (route is ShellRoute.PerekReader) {
            column.id = R.id.PerekReaderSurface
        }
        return column
    }

    /** The Hebrew title of every scaffoldable route — the destination's tile copy. */
    private fun titleOf(route: ShellRoute): String = when (route) {
        is ShellRoute.Home -> ShellCopy.LOADING_TITLE
        is ShellRoute.HomeSearch -> ShellCopy.SEARCH_PLACEHOLDER
        is ShellRoute.PerekReader -> READER_SCAFFOLD_TITLE
        is ShellRoute.Scaffold -> DESTINATION_TITLES[route.destination] ?: route.destination.routeName
    }

    private val DESTINATION_TITLES = mapOf(
        ShellRoute.ScaffoldDestination.LEARNING_CALENDAR to "לוח שנה",
        ShellRoute.ScaffoldDestination.PARASHA_LIST to "פרשה על הפרק",
        ShellRoute.ScaffoldDestination.MASORA to "מסורה על הפרק",
        ShellRoute.ScaffoldDestination.MOADIM_LIST to "מועדים על הפרק",
        ShellRoute.ScaffoldDestination.TANAHPEDIA to "תנכפדיה",
        ShellRoute.ScaffoldDestination.AUTHORS to "הרבנים הכותבים",
        ShellRoute.ScaffoldDestination.BULLETIN to "עלון יומי",
        ShellRoute.ScaffoldDestination.CONTACT to "יצירת קשר",
        ShellRoute.ScaffoldDestination.DONATIONS to "תרומות",
        ShellRoute.ScaffoldDestination.TERMS to "תנאי שימוש ופרטיות",
        ShellRoute.ScaffoldDestination.PREFERENCES to "העדפות",
    )

    private fun titleLabel(context: Context, text: String): TextView = TextView(context).apply {
        this.text = text
        textSize = TITLE_SIZE_SP
        setTextColor(ShellColors.TERTIARY_INK)
        setTypeface(typeface, Typeface.BOLD)
        textDirection = View.TEXT_DIRECTION_RTL
    }

    private fun detailLine(context: Context, text: String): TextView = TextView(context).apply {
        this.text = text
        textSize = DESCRIPTION_SIZE_SP
        setTextColor(ShellColors.BODY_INK)
        textDirection = View.TEXT_DIRECTION_RTL
        val params = LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
        )
        params.topMargin = ShellDimensions.dp(context, LINE_GAP_DP)
        layoutParams = params
    }

    private const val READER_SCAFFOLD_TITLE = "שלד קורא הפרק"
}
