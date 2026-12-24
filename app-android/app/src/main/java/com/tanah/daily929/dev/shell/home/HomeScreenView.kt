package com.tanah.daily929.dev.shell.home

import android.content.Context
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.shell.ShellColors
import com.tanah.daily929.dev.shell.ShellCopy
import com.tanah.daily929.dev.shell.ShellDimensions

private const val PAGE_PADDING_DP = 20f
private const val SECTION_GAP_DP = 18f
private const val VERSE_SIZE_SP = 15f
private const val VERSE_SOURCE_SIZE_SP = 12f

/**
 * The home screen assembly — header, featured card, decorative verse, and
 * tile grid inside the scrolling root, exactly the structure the home-screen
 * specification pins. Behavior callbacks are injected; the view itself is
 * passive and exposes only its contractual state transitions.
 */
internal class HomeScreenView(
    context: Context,
    callbacks: Callbacks,
) {
    /** Home affordance taps routed to the shell binder. */
    internal interface Callbacks {
        /** The preferences header affordance. */
        fun onPreferences()

        /** The global search fake field — pushes the search host. */
        fun onSearch()

        /** The resolved featured card — pushes the reader at the featured perek. */
        fun onFeaturedOpen()

        /** The featured-card retry affordance after a load failure. */
        fun onFeaturedRetry()

        /** A destination tile. */
        fun onTile(destination: ShellRoute.ScaffoldDestination)

        /** The ניווט בתנ"ך tile — opens the cascading 929 index. */
        fun onIndexPicker()
    }

    /** The scrolling root — carries the `HomeScrollView` automation id. */
    val view: View

    private val featuredCard: FeaturedCardView
    private val tileGrid: HomeTileGrid

    init {
        val column = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            val pad = ShellDimensions.dp(context, PAGE_PADDING_DP)
            setPadding(pad, pad, pad, pad)
        }
        column.addView(
            HomeHeaderSection.create(context, callbacks::onPreferences, callbacks::onSearch),
        )
        featuredCard = FeaturedCardView(context, callbacks::onFeaturedOpen, callbacks::onFeaturedRetry)
        column.addView(featuredCard.view, sectionLayout(context))
        column.addView(decorativeVerse(context), sectionLayout(context))
        tileGrid = HomeTileGrid(context, callbacks::onTile, callbacks::onIndexPicker)
        column.addView(tileGrid.view, sectionLayout(context))
        view = ScrollView(context).apply {
            id = R.id.HomeScrollView
            addView(column)
            setBackgroundColor(ShellColors.HOME_BACKGROUND)
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            textDirection = View.TEXT_DIRECTION_RTL
        }
    }

    /** The featured card enters or re-enters its disabled loading state. */
    fun showFeaturedLoading() = featuredCard.showLoading()

    /** The featured card resolves — the card becomes tappable exactly now. */
    fun showFeaturedResolved(model: FeaturedCardView.ResolvedModel) = featuredCard.showResolved(model)

    /** The featured card failure state — retry replaces the resolution. */
    fun showFeaturedError() = featuredCard.showError()

    /** Applies the masora preference visibility — the grid reflows live. */
    fun renderTiles(masoraVisible: Boolean) = tileGrid.render(masoraVisible)

    private fun decorativeVerse(context: Context): View {
        val column = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
        }
        column.addView(
            TextView(context).apply {
                text = ShellCopy.DECORATIVE_VERSE
                textSize = VERSE_SIZE_SP
                setTextColor(ShellColors.BODY_INK)
                textDirection = View.TEXT_DIRECTION_RTL
            },
        )
        column.addView(
            TextView(context).apply {
                text = ShellCopy.DECORATIVE_VERSE_SOURCE
                textSize = VERSE_SOURCE_SIZE_SP
                setTextColor(ShellColors.MUTED_INK)
                textDirection = View.TEXT_DIRECTION_RTL
            },
        )
        return column
    }

    private fun sectionLayout(context: Context): LinearLayout.LayoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
    ).apply { topMargin = ShellDimensions.dp(context, SECTION_GAP_DP) }
}
