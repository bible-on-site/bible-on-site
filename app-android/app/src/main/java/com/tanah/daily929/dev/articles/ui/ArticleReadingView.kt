package com.tanah.daily929.dev.articles.ui

import android.content.Context
import android.text.Spannable
import android.text.style.BackgroundColorSpan
import android.view.MotionEvent
import android.widget.LinearLayout
import android.widget.ScrollView
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.articles.ArticleSegmentKind
import com.tanah.daily929.dev.articles.HtmlMediaExtractor
import com.tanah.daily929.dev.articles.segmentedReadableBlockEnds
import com.tanah.daily929.dev.network.ArticleByIdOperation.ArticleDetail
import com.tanah.daily929.dev.reader.progress.ReadingProgressUnit
import com.tanah.daily929.dev.reader.ui.ProductionAutomation
import com.tanah.daily929.dev.reader.ui.readerWheelStep

/** Text participating in reading-progress measurement stops before the footnote/endnote apparatus. */
private fun countedRenderedSegments(html: String, renderer: ArticleHtmlTextRenderer): List<CharSequence> {
    val countedHtml = ARTICLE_FOOTNOTE_CONTAINER.find(html)?.let { html.take(it.range.first) } ?: html
    return HtmlMediaExtractor.extractSegments(countedHtml)
        .filter { it.kind == ArticleSegmentKind.HTML }
        .map { renderer.render(it.html.orEmpty()).toString() }
}

private val ARTICLE_FOOTNOTE_CONTAINER = Regex(
    """<(?:section|div|[ou]l|aside)\b[^>]*(?:doc-endnotes|doc-footnotes|""" +
        """class=['"][^'"]*\b(?:footnotes|endnotes)\b|""" +
        """aria-label=['"](?:הערות(?: שוליים)?|footnotes|endnotes))""",
    RegexOption.IGNORE_CASE,
)

/**
 * The article body's native scrolling surface. Body HTML is split into ordered
 * text, divider and media fragments; ordinary articles therefore keep the
 * established abstract-then-single-TextView child structure, while media
 * articles receive native deferred player surfaces at their document positions.
 */
internal class ArticleReadingView(
    context: Context,
    onLink: (String) -> Unit,
    private val onProgress: (Float) -> Unit,
    private val onScrollY: (Int) -> Unit,
) : ScrollView(context) {
    var onWheelOverflow: ((Int) -> Boolean)? = null
    private var pendingRestoreScrollY: Int? = null
    private var detailContentLoaded = false
    private val htmlRenderer = ArticleHtmlTextRenderer(context, onLink)
    private val segmentFactory = ArticleBodySegmentFactory(context, htmlRenderer)
    private val contentColumn = LinearLayout(context)
    private val abstractView = htmlRenderer.createTextView()
    private var bodySegments = ArticleBodySegments()
    private var units = emptyList<ReadingProgressUnit>()
    private var totalWords: Int? = null
    private var blockEnds = emptyList<Int>()
    private var lastLead: String? = null
    private var lastDetail: ArticleDetail? = null
    private var pendingMatch: ArticleSegmentSearchMatch? = null

    init {
        id = R.id.ArticleDetailContent
        clipToOutline = true
        ProductionAutomation.apply(this, "ArticleDetailContent")
        contentColumn.orientation = LinearLayout.VERTICAL
        val padding = (CONTENT_PADDING_DP * resources.displayMetrics.density).toInt()
        contentColumn.setPadding(padding, padding, padding, padding)
        contentColumn.addView(abstractView)
        addView(contentColumn)
    }

    /** Queues a saveable scroll position until the body has real measured content. */
    fun restoreScrollY(scrollY: Int) {
        pendingRestoreScrollY = scrollY.coerceAtLeast(0)
    }

    override fun dispatchGenericMotionEvent(event: MotionEvent): Boolean {
        val step = event.readerWheelStep()
        val atEdge = step != 0 && !canScrollVertically(step)
        return super.dispatchGenericMotionEvent(event) || (atEdge && onWheelOverflow?.invoke(step) == true)
    }

    /** Displays the loaded detail, preserving rendered players while unrelated style inputs update. */
    fun display(
        content: ArticleBodyContent,
        landing: ArticleSearchLanding,
        style: ArticleBodyStyle,
    ) {
        detailContentLoaded = content.detail != null
        abstractView.textSize = LEAD_SIZE_SP * style.scale
        abstractView.setTextColor(style.ink)
        bodySegments.text.forEach { segment ->
            segment.view.textSize = BODY_SIZE_SP * style.scale
            segment.view.setTextColor(style.ink)
        }
        bodySegments.media.forEach { media ->
            media.updateColors(style.mediaSurface, style.mediaControl, style.mediaOutline)
            media.updateVolume(style.lessonsVolume)
        }
        bodySegments.rules.forEach { it.setBackgroundColor(style.rule) }
        if (lastLead != content.lead) {
            lastLead = content.lead
            abstractView.text = htmlRenderer.render(content.lead.orEmpty())
        }
        if (lastDetail != content.detail) {
            lastDetail = content.detail
            totalWords = content.detail?.readingMetric?.wordCount
            units = content.detail?.progressUnits.orEmpty().map {
                ReadingProgressUnit(it.key, it.wordCount, it.cumulativeWords)
            }
            rebuildBody(content.detail?.articleContent.orEmpty(), landing, style)
        }
    }

    /** Rebuilds ordered native content for a newly loaded article detail. */
    private fun rebuildBody(html: String, landing: ArticleSearchLanding, style: ArticleBodyStyle) {
        clearBody()
        bodySegments = segmentFactory.buildInto(html, contentColumn, style)
        blockEnds = segmentedReadableBlockEnds(countedRenderedSegments(html, htmlRenderer))
        applySearchMatch(landing, style.highlight)
    }

    /** Removes only body fragments; the persistent lead abstract remains child zero. */
    private fun clearBody() {
        bodySegments.media.forEach(ArticleMediaPlayerView::release)
        bodySegments = ArticleBodySegments()
        pendingMatch = null
        blockEnds = emptyList()
        while (contentColumn.childCount > BODY_CHILD_START) {
            contentColumn.removeViewAt(contentColumn.childCount - 1)
        }
    }

    /**
     * Resolves the search hit in normalized joined-text coordinates, then clips
     * and projects it onto the owning rendered fragment. The excerpt owns
     * occurrence identity; the raw query never steals an earlier identical passage.
     */
    private fun applySearchMatch(landing: ArticleSearchLanding, highlight: Int) {
        val match = if (landing.excerpt.isNullOrBlank() && landing.phrase.isNullOrBlank()) {
            null
        } else {
            articleSegmentSearchMatch(
                bodySegments.text.map { it.rendered },
                landing.excerpt,
                landing.phrase,
            )
        }
        val target = match?.let { bodySegments.text.getOrNull(it.segment) }
        if (match != null && target != null) {
            val targetText = target.view.text as? Spannable
            if (targetText != null && match.endExclusive > match.start) {
                targetText.setSpan(BackgroundColorSpan(highlight), match.start, match.endExclusive, 0)
            }
        }
        pendingMatch = if (match != null && target != null) match else null
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        super.onLayout(changed, l, t, r, b)
        val match = pendingMatch
        if (match != null && scrollToMatch(match)) {
            pendingMatch = null
            pendingRestoreScrollY = null
        } else if (match == null) {
            pendingRestoreScrollY?.let { restoreY ->
                scrollTo(0, restoreY)
                if (scrollY == restoreY || detailContentLoaded) pendingRestoreScrollY = null
            }
        }
        publishProgress()
    }

    /** Scrolls to the beginning of the line containing [match]; false means measurement is not ready. */
    private fun scrollToMatch(match: ArticleSegmentSearchMatch): Boolean {
        val segment = bodySegments.text.getOrNull(match.segment)
        val layout = segment?.view?.layout
        val canScroll = segment != null && layout != null && segment.rendered.isNotEmpty()
        if (canScroll) {
            val offset = match.start.coerceIn(0, segment.rendered.length - 1)
            val lineTop = layout.getLineTop(layout.getLineForOffset(offset))
            scrollTo(0, segment.view.top + segment.view.totalPaddingTop + lineTop)
        }
        return canScroll
    }

    override fun onScrollChanged(l: Int, t: Int, oldl: Int, oldt: Int) {
        super.onScrollChanged(l, t, oldl, oldt)
        if (pendingRestoreScrollY == null || detailContentLoaded) onScrollY(t)
        publishProgress()
    }

    /** Publishes measured visual block boundaries in the scroll surface's own viewport coordinates. */
    private fun publishProgress() {
        if (units.isEmpty() || blockEnds.isEmpty() || bodySegments.text.isEmpty()) return
        val ends = articleProgressEnds(units, blockEnds, bodySegments.text) ?: return
        onProgress(articleReadingProgress(units, totalWords, ends, scrollY, scrollY + height))
    }

    private companion object {
        private const val LEAD_SIZE_SP = 19f
        private const val BODY_SIZE_SP = 17f
        private const val CONTENT_PADDING_DP = 16
        private const val BODY_CHILD_START = 1
    }
}
