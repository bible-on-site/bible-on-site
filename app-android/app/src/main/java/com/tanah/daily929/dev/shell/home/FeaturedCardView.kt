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

private const val HEADING_SIZE_SP = 13f
private const val SOURCE_SIZE_SP = 20f
private const val TITLE_SIZE_SP = 15f
private const val COUNT_SIZE_SP = 13f
private const val ACTION_SIZE_SP = 14f
private const val CARD_CORNER_DP = 16f
private const val CARD_PADDING_DP = 18f
private const val CARD_STROKE_DP = 1f
private const val ACTION_TOP_MARGIN_DP = 12f
private const val CAPTION_SIZE_SP = 12f

/**
 * The featured perek card with its three contractual states: loading
 * (disabled, `טוען את הפרק…`), resolved (enabled, carrying the perek source,
 * counts and mode-dependent copy), and error (`לא ניתן לטעון את הפרק כרגע`
 * with a retry affordance — never a spinner forever). The card is the primary
 * reader entry point; tapping it while unresolved must do nothing.
 */
internal class FeaturedCardView(
    context: Context,
    private val onOpen: () -> Unit,
    private val onRetry: () -> Unit,
) {
    /** The card view for insertion into the home column. */
    val view: View

    /** The mode-dependent copy set of the featured card. */
    internal data class Copy(
        /** Heading copy — mode dependent. */
        val heading: String,

        /** Caption copy or null when the mode hides it. */
        val caption: String?,

        /** Action-button copy. */
        val actionCopy: String,

        /** The article-count label — `מאמרים היום` or `מאמרים`. */
        val articleLabel: String,

        /** Whether the card resolves in today's mode — drives the accessibility announcement. */
        val todayMode: Boolean,
    )

    /** The resolved-card content model — copy precomputed by the home binder. */
    internal data class ResolvedModel(
        /** The mode-dependent copy set. */
        val copy: Copy,

        /** The perek source line (`בראשית א` style). */
        val source: String,

        /** The perek title, empty when the catalog carries none. */
        val title: String,

        /** Preformatted pesukim-count label (`16 פסוקים` shape). */
        val verseCountLabel: String,

        /** Preformatted article-count label, null when the snapshot count is unknown. */
        val articleCountLabel: String?,

        /** Preformatted action-button label including its arrow affordance. */
        val actionLabel: String,
    )

    private val heading: TextView
    private val caption: TextView
    private val source: TextView
    private val title: TextView
    private val verseCount: TextView
    private val articleCount: TextView
    private val action: TextView
    private val retry: TextView

    init {
        val cardContext = context
        heading = cardLabel(cardContext, HEADING_SIZE_SP, ShellColors.PRIMARY, bold = true)
        caption = cardLabel(cardContext, CAPTION_SIZE_SP, ShellColors.MUTED_INK)
        source = cardLabel(cardContext, SOURCE_SIZE_SP, ShellColors.TERTIARY_INK, bold = true)
            .apply { id = R.id.HomeDailySource }
        title = cardLabel(cardContext, TITLE_SIZE_SP, ShellColors.BODY_INK).apply {
            maxLines = MAX_TITLE_LINES
        }
        verseCount = cardLabel(cardContext, COUNT_SIZE_SP, ShellColors.MUTED_INK).apply { id = R.id.HomeVerseCount }
        articleCount = cardLabel(cardContext, COUNT_SIZE_SP, ShellColors.MUTED_INK).apply { id = R.id.HomeArticleCount }
        action = cardLabel(cardContext, ACTION_SIZE_SP, ShellColors.ON_PRIMARY, bold = true)
        retry = cardLabel(cardContext, ACTION_SIZE_SP, ShellColors.PRIMARY, bold = true)
        view = buildCard(cardContext)
        showLoading()
    }

    /** The loading state — the card exists but is disabled and carries no resolution. */
    fun showLoading() {
        heading.text = ""
        caption.visibility = View.GONE
        source.text = ShellCopy.FEATURED_LOADING
        title.visibility = View.GONE
        verseCount.visibility = View.GONE
        articleCount.visibility = View.GONE
        action.visibility = View.GONE
        retry.visibility = View.GONE
        view.isEnabled = false
        view.contentDescription = ShellCopy.FEATURED_LOADING
    }

    /** The resolved state — every contractual element populated and the card enabled. */
    fun showResolved(model: ResolvedModel) {
        heading.text = model.copy.heading
        caption.visibility = if (model.copy.caption == null) View.GONE else View.VISIBLE
        caption.text = model.copy.caption.orEmpty()
        source.text = model.source
        title.visibility = if (model.title.isEmpty()) View.GONE else View.VISIBLE
        title.text = model.title
        verseCount.visibility = View.VISIBLE
        verseCount.text = model.verseCountLabel
        articleCount.visibility = if (model.articleCountLabel == null) View.GONE else View.VISIBLE
        articleCount.text = model.articleCountLabel.orEmpty()
        action.visibility = View.VISIBLE
        action.text = model.actionLabel
        retry.visibility = View.GONE
        view.isEnabled = true
        val prefix = if (model.copy.todayMode) {
            ShellCopy.FEATURED_ACCESSIBILITY_TODAY_PREFIX
        } else {
            ShellCopy.FEATURED_ACCESSIBILITY_LAST_LEARNT_PREFIX
        }
        view.contentDescription = prefix + model.source
    }

    /** The error state — the contract requires a retry affordance, never a dead card. */
    fun showError() {
        heading.text = ""
        caption.visibility = View.GONE
        source.text = ShellCopy.FEATURED_ERROR
        title.visibility = View.GONE
        verseCount.visibility = View.GONE
        articleCount.visibility = View.GONE
        action.visibility = View.GONE
        retry.visibility = View.VISIBLE
        retry.text = ShellCopy.FEATURED_RETRY
        view.isEnabled = false
        view.contentDescription = ShellCopy.FEATURED_ERROR
    }

    private fun buildCard(context: Context): View {
        val column = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            val pad = ShellDimensions.dp(context, CARD_PADDING_DP)
            setPadding(pad, pad, pad, pad)
        }
        column.addView(heading)
        column.addView(caption)
        column.addView(source)
        column.addView(title)
        column.addView(verseCount)
        column.addView(articleCount)
        column.addView(actionButton(context), topMargin(context))
        column.addView(retryButton(context), topMargin(context))
        return column.apply {
            id = R.id.HomeDailyPerek
            background = GradientDrawable().apply {
                shape = GradientDrawable.RECTANGLE
                cornerRadius = ShellDimensions.dpFloat(context, CARD_CORNER_DP)
                setColor(ShellColors.HOME_BACKGROUND)
                setStroke(ShellDimensions.dp(context, CARD_STROKE_DP), ShellColors.CARD_STROKE)
            }
            isClickable = true
            setOnClickListener { if (isEnabled) onOpen() }
        }
    }

    private fun actionButton(context: Context): View = action.apply {
        gravity = Gravity.CENTER
        background = GradientDrawable().apply {
            shape = GradientDrawable.RECTANGLE
            cornerRadius = ShellDimensions.dpFloat(context, CARD_CORNER_DP)
            setColor(ShellColors.PRIMARY)
        }
        val pad = ShellDimensions.dp(context, ACTION_TOP_MARGIN_DP)
        setPadding(pad, pad / 2, pad, pad / 2)
    }

    private fun retryButton(context: Context): View = retry.apply {
        gravity = Gravity.CENTER
        val pad = ShellDimensions.dp(context, ACTION_TOP_MARGIN_DP)
        setPadding(pad, pad / 2, pad, pad / 2)
        setOnClickListener { onRetry() }
    }

    private fun cardLabel(context: Context, sizeSp: Float, color: Int, bold: Boolean = false): TextView =
        TextView(context).apply {
            textSize = sizeSp
            setTextColor(color)
            textDirection = View.TEXT_DIRECTION_RTL
            if (bold) {
                setTypeface(typeface, Typeface.BOLD)
            }
        }

    private fun topMargin(context: Context): LinearLayout.LayoutParams = LinearLayout.LayoutParams(
        LinearLayout.LayoutParams.MATCH_PARENT,
        LinearLayout.LayoutParams.WRAP_CONTENT,
    ).apply { topMargin = ShellDimensions.dp(context, ACTION_TOP_MARGIN_DP) }

    private companion object {
        private const val MAX_TITLE_LINES = 2
    }
}
