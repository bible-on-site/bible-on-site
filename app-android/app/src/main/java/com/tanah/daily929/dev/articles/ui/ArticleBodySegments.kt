package com.tanah.daily929.dev.articles.ui

import android.content.Context
import android.text.SpannableString
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import com.tanah.daily929.dev.articles.ArticleContentSegment
import com.tanah.daily929.dev.articles.ArticleMediaType
import com.tanah.daily929.dev.articles.ArticleSegmentKind
import com.tanah.daily929.dev.articles.HtmlMediaExtractor

/** One rendered text run and the native view currently presenting it. */
internal data class ArticleTextSegment(
    val view: TextView,
    val rendered: SpannableString,
)

/** The ordered native views produced from one article body. */
internal data class ArticleBodySegments(
    val text: List<ArticleTextSegment> = emptyList(),
    val media: List<ArticleMediaPlayerView> = emptyList(),
    val rules: List<View> = emptyList(),
)

/** Appends extracted article fragments to a body column while preserving their document order. */
internal class ArticleBodySegmentFactory(
    private val context: Context,
    private val renderer: ArticleHtmlTextRenderer,
) {
    /** Builds and appends every extracted fragment of [html]. */
    fun buildInto(
        html: String,
        column: LinearLayout,
        style: ArticleBodyStyle,
    ): ArticleBodySegments {
        val accumulated = AccumulatedSegments()
        HtmlMediaExtractor.extractSegments(html).forEach { segment ->
            addSegment(segment, column, style, accumulated)
        }
        return ArticleBodySegments(accumulated.text, accumulated.media, accumulated.rules)
    }

    private fun addSegment(
        segment: ArticleContentSegment,
        column: LinearLayout,
        style: ArticleBodyStyle,
        accumulated: AccumulatedSegments,
    ) {
        when (segment.kind) {
            ArticleSegmentKind.HTML -> addTextSegment(segment.html.orEmpty(), column, style, accumulated.text)
            ArticleSegmentKind.HORIZONTAL_RULE -> addHorizontalRule(column, style, accumulated.rules)
            ArticleSegmentKind.MEDIA -> addMediaSegment(segment, column, style, accumulated.media)
        }
    }

    /** Adds a text fragment without introducing a separator the source document does not have. */
    private fun addTextSegment(
        html: String,
        column: LinearLayout,
        style: ArticleBodyStyle,
        text: MutableList<ArticleTextSegment>,
    ) {
        if (html.isBlank()) return
        val rendered = SpannableString(renderer.render(html))
        val view = renderer.createTextView().apply {
            textSize = BODY_SIZE_SP * style.scale
            setTextColor(style.ink)
            this.text = rendered
        }
        column.addView(
            view,
            bodyChildParams(column, LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT),
        )
        text += ArticleTextSegment(view, rendered)
    }

    /** Adds the native representation of a divider-only fragment. */
    private fun addHorizontalRule(
        column: LinearLayout,
        style: ArticleBodyStyle,
        rules: MutableList<View>,
    ) {
        val rule = View(context)
        val margin = dp(RULE_MARGIN_DP)
        val params = bodyChildParams(column, LinearLayout.LayoutParams.MATCH_PARENT, dp(RULE_HEIGHT_DP))
        params.topMargin += margin
        params.bottomMargin = margin
        rule.setBackgroundColor(style.rule)
        column.addView(rule, params)
        rules += rule
    }

    /** Adds one deferred media surface using the reference app's fixed surface heights. */
    private fun addMediaSegment(
        segment: ArticleContentSegment,
        column: LinearLayout,
        style: ArticleBodyStyle,
        media: MutableList<ArticleMediaPlayerView>,
    ) {
        val type = segment.mediaType ?: return
        val url = segment.mediaUrl ?: return
        val surface = ArticleMediaPlayerView(context, type, url, style.lessonsVolume)
        surface.updateColors(style.mediaSurface, style.mediaControl, style.mediaOutline)
        val height = if (type == ArticleMediaType.VIDEO) VIDEO_HEIGHT_DP else AUDIO_HEIGHT_DP
        column.addView(surface, bodyChildParams(column, LinearLayout.LayoutParams.MATCH_PARENT, dp(height)))
        media += surface
    }

    /** The reference vertical stack separates adjacent dynamic body children, including mixed media. */
    private fun bodyChildParams(
        column: LinearLayout,
        width: Int,
        height: Int,
    ): LinearLayout.LayoutParams {
        val params = LinearLayout.LayoutParams(width, height)
        if (column.childCount > BODY_CHILD_COUNT_BEFORE_BODY) {
            params.topMargin = dp(SEGMENT_SPACING_DP)
        }
        return params
    }

    private fun dp(value: Int): Int = (value * context.resources.displayMetrics.density).toInt()

    /** Mutable native-view accumulation while extraction emits its ordered fragments. */
    private class AccumulatedSegments(
        val text: MutableList<ArticleTextSegment> = mutableListOf(),
        val media: MutableList<ArticleMediaPlayerView> = mutableListOf(),
        val rules: MutableList<View> = mutableListOf(),
    )

    private companion object {
        private const val BODY_SIZE_SP = 17f
        private const val VIDEO_HEIGHT_DP = 220
        private const val AUDIO_HEIGHT_DP = 80
        private const val RULE_HEIGHT_DP = 1
        private const val RULE_MARGIN_DP = 12
        private const val SEGMENT_SPACING_DP = 8
        private const val BODY_CHILD_COUNT_BEFORE_BODY = 1
    }
}
