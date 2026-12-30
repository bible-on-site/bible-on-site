package com.tanah.daily929.dev.articles.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.os.Build
import android.text.SpannableString
import android.text.method.LinkMovementMethod
import android.text.style.BackgroundColorSpan
import android.view.MotionEvent
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.analytics.AnalyticsScreen
import com.tanah.daily929.dev.analytics.AnalyticsScreens
import com.tanah.daily929.dev.analytics.AnalyticsVisit
import com.tanah.daily929.dev.articles.ArticleRepository
import com.tanah.daily929.dev.articles.readableBlockEnds
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.network.ArticleByIdOperation.ArticleDetail
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.GraphQLOperationException
import com.tanah.daily929.dev.network.ReaderAuthor
import com.tanah.daily929.dev.network.ReaderReadingMetric
import com.tanah.daily929.dev.reader.progress.ReadingProgressUnit
import com.tanah.daily929.dev.reader.ui.ProductionAutomation
import com.tanah.daily929.dev.reader.ui.perushim.CommentaryHtmlRenderer
import com.tanah.daily929.dev.reader.ui.readerWheelStep
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.theme.alHeperekTextView
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
internal fun ArticleDetailScreen(
    route: ShellRoute.ArticleDetail,
    data: ArticleDetailData,
    fontFactor: Float,
    actions: ArticleDetailActions,
    modifier: Modifier = Modifier,
) {
    val snapshot = data.snapshot
    val repository = data.repository
    val header = snapshot?.articles?.firstOrNull { it.id == route.articleId }
    var detail by remember(route) { mutableStateOf<ArticleDetail?>(null) }
    var failed by remember(route) { mutableStateOf(false) }
    var missing by remember(route) { mutableStateOf(false) }
    var attempt by remember(route) { mutableIntStateOf(0) }
    var progress by remember(route) { mutableFloatStateOf(0f) }
    val context = LocalContext.current
    val author = snapshot?.authors?.firstOrNull { it.id == (detail?.authorId ?: header?.authorId) }
    val title = detail?.name ?: header?.name.orEmpty()
    val metric = if (detail == null) header?.readingMetric else detail?.readingMetric
    val scrollPositions = rememberSaveable(saver = ArticleDetailScrollPositions.saver) {
        ArticleDetailScrollPositions()
    }
    ArticleDetailAnalytics(route, data, detail, missing)
    LaunchedEffect(route, attempt, header?.revision) {
        failed = false
        missing = false
        when (val loaded = withContext(Dispatchers.IO) { loadArticle(repository, route, header?.revision) }) {
            is ArticleLoadOutcome.Loaded -> detail = loaded.detail
            ArticleLoadOutcome.Missing -> {
                failed = true
                missing = true
            }
            ArticleLoadOutcome.Failure -> failed = true
        }
    }
    Column(modifier.fillMaxSize()) {
        val canonicalPerek = detail?.perekId ?: header?.perekId ?: route.perekId
        ArticleTopBar(
            title.ifBlank { "מאמר" }, "ArticleDetailMenuButton", actions.back,
            share = articleShareAction(context, route, canonicalPerek, title, author),
        )
        ArticleMetadata(author, metric, detail?.progressUnits.orEmpty().isNotEmpty(), progress, actions.openAuthor)
        if (failed) ArticleLoadFailure("לא ניתן לטעון את המאמר", { attempt++ })
        if (!failed && detail == null) CircularProgressIndicator(Modifier.padding(16.dp))
        ArticleBody(
            content = ArticleBodyContent(route.articleId, detail?.abstract ?: header?.abstract, detail),
            landing = ArticleSearchLanding(route.searchExcerpt, route.searchPhrase),
            fontFactor = fontFactor,
            scrollPositions = scrollPositions,
            callbacks = ArticleBodyCallbacks(actions.openLink, { progress = it }, actions.wheelOverflow),
        )
    }
}

/** One resolution state of an article-detail visit: unresolved fallback or canonical detail metadata. */
internal data class ArticleDetailAnalyticsKey(
    val route: ShellRoute.ArticleDetail,
    val resolved: Boolean,
)

/** A resolved analytics state and the exactly-once key representing that visible state. */
internal data class ArticleDetailAnalyticsReport(
    val key: ArticleDetailAnalyticsKey,
    val screen: AnalyticsScreen,
)

/** Resolves delayed detail metadata without consuming the visit for a transient fetch failure. */
internal fun articleDetailAnalyticsReport(
    route: ShellRoute.ArticleDetail,
    detail: ArticleDetail?,
    missing: Boolean,
    perekSource: (Int) -> String?,
): ArticleDetailAnalyticsReport? {
    val resolved = detail?.takeIf { it.id == route.articleId }
    return when {
        resolved != null -> ArticleDetailAnalyticsReport(
            key = ArticleDetailAnalyticsKey(route, resolved = true),
            screen = AnalyticsScreens.forArticle(
                resolved.id,
                articleAnalyticsTitle(resolved.name, resolved.abstract),
                resolved.perekId,
                resolved.perekId.takeIf { it > 0 }?.let(perekSource),
            ),
        )
        missing || detail != null -> ArticleDetailAnalyticsReport(
            key = ArticleDetailAnalyticsKey(route, resolved = false),
            // Only resolved article metadata proves the canonical perek. A terminal absence or
            // inconsistent payload therefore keeps the stable app family instead of fabricating a web row.
            screen = AnalyticsScreens.forArticle(route.articleId, null, null, null),
        )
        else -> null
    }
}

/** Reports the article only when its canonical detail metadata or terminal absence is known. */
@Composable
private fun ArticleDetailAnalytics(
    route: ShellRoute.ArticleDetail,
    data: ArticleDetailData,
    detail: ArticleDetail?,
    missing: Boolean,
) {
    val analyticsVisit = remember(route) { AnalyticsVisit<ArticleDetailAnalyticsKey>() }
    DisposableEffect(analyticsVisit) {
        analyticsVisit.begin()
        onDispose { analyticsVisit.end() }
    }
    val analyticsReport = articleDetailAnalyticsReport(route, detail, missing, data.perekSource)
    LaunchedEffect(analyticsVisit, analyticsReport) {
        analyticsReport?.let { report ->
            analyticsVisit.report(report.key) { report.screen }
        }
    }
}

@Composable
private fun ArticleMetadata(
    author: ReaderAuthor?,
    metric: ReaderReadingMetric?,
    hasProgress: Boolean,
    progress: Float,
    openAuthor: (Int) -> Unit,
) {
    if (hasProgress && (metric?.wordCount ?: 0) > 0) {
        LinearProgressIndicator(
            progress = { progress },
            modifier = Modifier.fillMaxWidth().automationResourceId("ArticleReadingProgressBar"),
        )
    }
    if (author != null) AuthorPortraitButton(author, openAuthor)
    articleReadingTimeLabel(metric)?.let {
        Text(it, Modifier.padding(horizontal = 16.dp).automationResourceId("ArticleDetailReadingTimeBadge"))
    }
}

/** Distinguishes a terminal absent article from a transient fetch failure for analytics exactly-once semantics. */
private sealed interface ArticleLoadOutcome {
    data class Loaded(val detail: ArticleDetail) : ArticleLoadOutcome
    data object Missing : ArticleLoadOutcome
    data object Failure : ArticleLoadOutcome
}

private fun loadArticle(
    repository: ArticleRepository,
    route: ShellRoute.ArticleDetail,
    revision: Int?,
): ArticleLoadOutcome = try {
    repository.open(route.articleId, revision, route.searchPhrase != null || route.searchExcerpt != null)
        ?.let(ArticleLoadOutcome::Loaded)
        ?: ArticleLoadOutcome.Missing
} catch (_: IOException) {
    ArticleLoadOutcome.Failure
} catch (_: GraphQLOperationException) {
    ArticleLoadOutcome.Failure
}

/** The public article title, with the heading/abstract fallback the MAUI analytics contract uses. */
internal fun articleAnalyticsTitle(name: String?, abstract: String?): String? =
    name?.takeIf { it.isNotBlank() } ?: shortArticleAbstract(abstract)

private fun shortArticleAbstract(html: String?): String? {
    if (html.isNullOrBlank()) return null
    val headingStart = html.indexOf("<H1>", ignoreCase = true)
    val headingEnd = html.indexOf("</H1>", ignoreCase = true)
    val content = if (headingStart >= 0 && headingEnd > headingStart) {
        html.substring(headingStart + H1_OPEN_LENGTH, headingEnd)
    } else {
        html
    }
    return HTML_TAGS.replace(content, "").trim().takeIf { it.isNotBlank() }
}

private const val H1_OPEN_LENGTH = 4
private val HTML_TAGS = Regex("<[^>]+>")

private fun articleShareAction(
    context: Context,
    route: ShellRoute.ArticleDetail,
    canonicalPerekId: Int,
    title: String,
    author: ReaderAuthor?,
): (() -> Unit)? {
    if (title.isBlank() || author == null) return null
    return { shareArticle(context, route.copy(perekId = canonicalPerekId), title, author.name) }
}

private fun shareArticle(context: Context, route: ShellRoute.ArticleDetail, title: String, author: String) {
    val text = "$title - $author"
    val url = "https://תנך.co.il/929/${route.perekId}/${route.articleId}"
    val send = Intent(Intent.ACTION_SEND).setType("text/plain")
        .putExtra(Intent.EXTRA_TEXT, "$text\n$url")
    try {
        context.startActivity(Intent.createChooser(send, "שתף מאמר"))
    } catch (_: ActivityNotFoundException) {
        android.util.Log.w("ArticleDetail", "No share activity")
    }
}

/** The exact search-match identity a search-result tap carries into the article body. */
private data class ArticleSearchLanding(
    val excerpt: String?,
    val phrase: String?,
)

/** The article content inputs of the body surface — identity, lead abstract and loaded detail. */
private data class ArticleBodyContent(
    val articleId: Int,
    val lead: String?,
    val detail: ArticleDetail?,
)

/** The body surface's outward events. */
private data class ArticleBodyCallbacks(
    val link: (String) -> Unit,
    val progress: (Float) -> Unit,
    val wheelOverflow: ((Int) -> Boolean)?,
)

/** The display style of one body render — text scale, ink and search-highlight colors. */
private data class ArticleBodyStyle(
    val scale: Float,
    val ink: Int,
    val highlight: Int,
)

/** Saveable body positions by article; plain storage avoids recomposing on every scroll pixel. */
internal class ArticleDetailScrollPositions(initialPositions: Map<Int, Int> = emptyMap()) {
    private val positions = HashMap(initialPositions)

    fun scrollY(articleId: Int): Int = positions[articleId] ?: 0

    fun update(articleId: Int, scrollY: Int) {
        positions[articleId] = scrollY.coerceAtLeast(0)
    }

    companion object {
        val saver = Saver<ArticleDetailScrollPositions, HashMap<Int, Int>>(
            save = { HashMap(it.positions) },
            restore = { ArticleDetailScrollPositions(it) },
        )
    }
}

@Composable
private fun ArticleBody(
    content: ArticleBodyContent,
    landing: ArticleSearchLanding,
    fontFactor: Float,
    scrollPositions: ArticleDetailScrollPositions,
    callbacks: ArticleBodyCallbacks,
) {
    val palette = MaterialTheme.colorScheme
    val link by rememberUpdatedState(callbacks.link)
    val progress by rememberUpdatedState(callbacks.progress)
    val wheelOverflow by rememberUpdatedState(callbacks.wheelOverflow)
    key(content, landing) {
        AndroidView(
            modifier = Modifier.fillMaxWidth()
                .navigationBarsPadding()
                .padding(bottom = 8.dp)
                .automationResourceId("ArticleDetailContent"),
            factory = {
                ArticleReadingView(
                    context = it,
                    onLink = { href -> link(href) },
                    onProgress = { fraction -> progress(fraction) },
                    onScrollY = { scrollY -> scrollPositions.update(content.articleId, scrollY) },
                ).apply { restoreScrollY(scrollPositions.scrollY(content.articleId)) }
            },
            update = { view ->
                view.onWheelOverflow = wheelOverflow
                view.display(
                    content = content,
                    landing = landing,
                    style = ArticleBodyStyle(
                        scale = fontFactor,
                        ink = palette.onSurface.toArgb(),
                        highlight = palette.secondaryContainer.toArgb(),
                    ),
                )
            },
        )
    }
}

private class ArticleReadingView(
    context: Context,
    private val onLink: (String) -> Unit,
    private val onProgress: (Float) -> Unit,
    private val onScrollY: (Int) -> Unit,
) : ScrollView(context) {
    var onWheelOverflow: ((Int) -> Boolean)? = null
    private var pendingRestoreScrollY: Int? = null
    private var detailContentLoaded = false
    private val abstractView = textView()
    private val bodyView = textView()
    private var units = emptyList<ReadingProgressUnit>()
    private var totalWords: Int? = null
    private var blockEnds = emptyList<Int>()
    private var lastLead: String? = null
    private var lastDetail: ArticleDetail? = null
    private var pendingMatchOffset: Int? = null

    init {
        id = R.id.ArticleDetailContent
        clipToOutline = true
        ProductionAutomation.apply(this, "ArticleDetailContent")
        addView(LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            val padding = (16 * resources.displayMetrics.density).toInt()
            setPadding(padding, padding, padding, padding)
            addView(abstractView)
            addView(bodyView)
        })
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

    fun display(
        content: ArticleBodyContent,
        landing: ArticleSearchLanding,
        style: ArticleBodyStyle,
    ) {
        detailContentLoaded = content.detail != null
        abstractView.textSize = LEAD_SIZE_SP * style.scale
        bodyView.textSize = BODY_SIZE_SP * style.scale
        abstractView.setTextColor(style.ink)
        bodyView.setTextColor(style.ink)
        if (lastLead != content.lead) {
            lastLead = content.lead
            abstractView.text = render(content.lead.orEmpty())
        }
        if (lastDetail != content.detail) {
            lastDetail = content.detail
            totalWords = content.detail?.readingMetric?.wordCount
            units = content.detail?.progressUnits.orEmpty().map {
                ReadingProgressUnit(it.key, it.wordCount, it.cumulativeWords)
            }
            val html = content.detail?.articleContent.orEmpty()
            val rendered = SpannableString(render(html))
            val counted = render(FOOTNOTE_CONTAINER.find(html)?.let { html.take(it.range.first) } ?: html)
            blockEnds = readableBlockEnds(counted)
            applySearchMatch(rendered, landing.excerpt, landing.phrase, style.highlight)
            bodyView.text = rendered
        }
    }

    /**
     * Resolves the search hit in normalized article coordinates, then projects
     * it onto the rendered text. The excerpt owns occurrence identity; the raw
     * query never steals an earlier identical passage.
     */
    private fun applySearchMatch(
        rendered: SpannableString,
        excerpt: String?,
        phrase: String?,
        highlight: Int,
    ) {
        pendingMatchOffset = null
        if (excerpt.isNullOrBlank() && phrase.isNullOrBlank()) return
        val match = articleSearchMatch(rendered.toString(), excerpt, phrase) ?: return
        if (match.endExclusive > match.start) {
            rendered.setSpan(BackgroundColorSpan(highlight), match.start, match.endExclusive, 0)
        }
        pendingMatchOffset = match.start
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        super.onLayout(changed, l, t, r, b)
        val offset = pendingMatchOffset
        val layout = bodyView.layout
        if (offset != null && layout != null) {
            pendingMatchOffset = null
            pendingRestoreScrollY = null
            scrollTo(0, bodyTop() + layout.getLineTop(layout.getLineForOffset(offset)))
        } else {
            pendingRestoreScrollY?.let { restoreY ->
                scrollTo(0, restoreY)
                if (scrollY == restoreY || detailContentLoaded) pendingRestoreScrollY = null
            }
        }
        publishProgress()
    }

    override fun onScrollChanged(l: Int, t: Int, oldl: Int, oldt: Int) {
        super.onScrollChanged(l, t, oldl, oldt)
        if (pendingRestoreScrollY == null || detailContentLoaded) onScrollY(t)
        publishProgress()
    }

    private fun publishProgress() {
        val layout = bodyView.layout ?: return
        if (units.isEmpty() || blockEnds.isEmpty()) return
        val ends = units.indices.map { index ->
            val block = units[index].key.toIntOrNull() ?: index
            val offset = blockEnds.getOrElse(block) { blockEnds.last() }.coerceIn(0, bodyView.length())
            layout.getLineBottom(layout.getLineForOffset((offset - 1).coerceAtLeast(0)))
        }
        val viewportTop = scrollY - bodyTop()
        onProgress(articleReadingProgress(units, totalWords, ends, viewportTop, viewportTop + height))
    }

    private fun bodyTop(): Int = bodyView.top + bodyView.totalPaddingTop

    private fun render(html: String): CharSequence = CommentaryHtmlRenderer.render(
        context,
        UNSUPPORTED_HTML.replace(html, ""),
        onLink,
    )

    private fun textView() = alHeperekTextView(context).apply {
        layoutDirection = View.LAYOUT_DIRECTION_RTL
        textDirection = View.TEXT_DIRECTION_RTL
        textAlignment = View.TEXT_ALIGNMENT_VIEW_START
        movementMethod = LinkMovementMethod.getInstance()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            justificationMode = android.graphics.text.LineBreaker.JUSTIFICATION_MODE_INTER_WORD
        }
    }

    private companion object {
        private const val LEAD_SIZE_SP = 19f
        private const val BODY_SIZE_SP = 17f
        private val FOOTNOTE_CONTAINER = Regex(
            """<(?:section|div|[ou]l|aside)\b[^>]*(?:doc-endnotes|doc-footnotes|""" +
                """class=['"][^'"]*\b(?:footnotes|endnotes)\b|""" +
                """aria-label=['"](?:הערות(?: שוליים)?|footnotes|endnotes))""",
            RegexOption.IGNORE_CASE,
        )
        private val UNSUPPORTED_HTML = Regex(
            """<(script|style|iframe)\b[^>]*>.*?</\1\s*>""",
            setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL),
        )
    }
}
