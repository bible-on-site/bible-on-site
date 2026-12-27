package com.tanah.daily929.dev.articles.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.os.Build
import android.text.SpannableString
import android.text.method.LinkMovementMethod
import android.text.style.BackgroundColorSpan
import android.view.View
import android.widget.LinearLayout
import android.widget.ScrollView
import androidx.core.view.doOnPreDraw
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
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.articles.ArticleRepository
import com.tanah.daily929.dev.articles.readableBlockEnds
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.network.ArticleByIdOperation.ArticleDetail
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.GraphQLOperationException
import com.tanah.daily929.dev.network.ReaderAuthor
import com.tanah.daily929.dev.network.ReaderReadingMetric
import com.tanah.daily929.dev.reader.perushim.ReadingTimeFormatter
import com.tanah.daily929.dev.reader.progress.ReadingProgressEngine
import com.tanah.daily929.dev.reader.progress.ReadingProgressUnit
import com.tanah.daily929.dev.reader.ui.ProductionAutomation
import com.tanah.daily929.dev.reader.ui.perushim.CommentaryHtmlRenderer
import com.tanah.daily929.dev.search.SearchMatch
import com.tanah.daily929.dev.search.SearchText
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.theme.alHeperekTextView
import java.io.IOException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** The article-data provision edge of the detail screen — starter headers plus the body-fetching repository. */
internal data class ArticleDetailData(
    val snapshot: GetStarterOperation.StarterSnapshot?,
    val repository: ArticleRepository,
)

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
    var attempt by remember(route) { mutableIntStateOf(0) }
    var progress by remember(route) { mutableFloatStateOf(0f) }
    val context = LocalContext.current
    val author = snapshot?.authors?.firstOrNull { it.id == (detail?.authorId ?: header?.authorId) }
    val title = detail?.name ?: header?.name.orEmpty()
    val metric = if (detail == null) header?.readingMetric else detail?.readingMetric
    LaunchedEffect(route, attempt, header?.revision) {
        failed = false
        val loaded = withContext(Dispatchers.IO) { loadArticle(repository, route, header?.revision) }
        if (loaded == null) failed = true else detail = loaded
    }
    Column(modifier.fillMaxSize()) {
        val canonicalPerek = detail?.perekId ?: header?.perekId ?: route.perekId
        ArticleTopBar(
            title.ifBlank { "מאמר" }, "ArticleDetailMenuButton", actions.back,
            share = if (title.isNotBlank() && author != null) {
                { shareArticle(context, route.copy(perekId = canonicalPerek), title, author.name) }
            } else null,
        )
        ArticleMetadata(author, metric, detail?.progressUnits.orEmpty().isNotEmpty(), progress, actions.openAuthor)
        if (failed) ArticleLoadFailure("לא ניתן לטעון את המאמר", { attempt++ })
        if (!failed && detail == null) CircularProgressIndicator(Modifier.padding(16.dp))
        ArticleBody(
            content = ArticleBodyContent(lead = detail?.abstract ?: header?.abstract, detail = detail),
            landing = ArticleSearchLanding(route.searchExcerpt, route.searchPhrase),
            fontFactor = fontFactor,
            onLink = actions.openLink,
            onProgress = { progress = it },
        )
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
    ReadingTimeFormatter.formatReadingTimeLabel(metric?.estimatedSeconds)?.let {
        Text(it, Modifier.padding(horizontal = 16.dp).automationResourceId("ArticleDetailReadingTimeBadge"))
    }
}

private fun loadArticle(
    repository: ArticleRepository,
    route: ShellRoute.ArticleDetail,
    revision: Int?,
): ArticleDetail? = try {
    repository.open(route.articleId, revision, route.searchPhrase != null || route.searchExcerpt != null)
} catch (_: IOException) {
    null
} catch (_: GraphQLOperationException) {
    null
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

/** The article content inputs of the body surface — the lead abstract plus the loaded detail. */
private data class ArticleBodyContent(
    val lead: String?,
    val detail: ArticleDetail?,
)

/** The display style of one body render — text scale, ink and search-highlight colors. */
private data class ArticleBodyStyle(
    val scale: Float,
    val ink: Int,
    val highlight: Int,
)

@Composable
private fun ArticleBody(
    content: ArticleBodyContent,
    landing: ArticleSearchLanding,
    fontFactor: Float,
    onLink: (String) -> Unit,
    onProgress: (Float) -> Unit,
) {
    val palette = MaterialTheme.colorScheme
    val link by rememberUpdatedState(onLink)
    val progress by rememberUpdatedState(onProgress)
    key(content, landing) {
        AndroidView(
            modifier = Modifier.fillMaxWidth()
                .navigationBarsPadding()
                .padding(bottom = 8.dp)
                .automationResourceId("ArticleDetailContent"),
            factory = { ArticleReadingView(it, { href -> link(href) }, { fraction -> progress(fraction) }) },
            update = { view ->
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
) : ScrollView(context) {
    private val abstractView = textView()
    private val bodyView = textView()
    private var units = emptyList<ReadingProgressUnit>()
    private var totalWords: Int? = null
    private var blockEnds = emptyList<Int>()
    private var lastLead: String? = null
    private var lastDetail: ArticleDetail? = null
    private var matchOffset = -1
    private var matchLength = 0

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
        setOnScrollChangeListener { _, _, _, _, _ -> publishProgress() }
        addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ -> publishProgress() }
    }

    fun display(
        content: ArticleBodyContent,
        landing: ArticleSearchLanding,
        style: ArticleBodyStyle,
    ) {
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
        matchOffset = -1
        matchLength = 0
        if (excerpt.isNullOrBlank() && phrase.isNullOrBlank()) {
            return
        }
        val plain = rendered.toString()
        val span = SearchMatch.locateByExcerptNormalized(SearchText.normalize(plain), excerpt, phrase)
            ?: return
        val (start, end) = SearchMatch.toRawRange(plain, span)
        matchOffset = start
        matchLength = end - start
        if (matchLength > 0) {
            rendered.setSpan(BackgroundColorSpan(highlight), matchOffset, matchOffset + matchLength, 0)
        }
        bodyView.doOnPreDraw { scrollToMatch() }
    }

    private fun scrollToMatch() {
        val layout = bodyView.layout ?: return
        val line = layout.getLineForOffset(matchOffset)
        scrollTo(0, bodyTop() + layout.getLineTop(line))
    }

    private fun publishProgress() {
        val layout = bodyView.layout ?: return
        if (units.isEmpty() || blockEnds.isEmpty()) return
        val end = units.size - 1
        val ends = units.indices.map { index ->
            val block = units[index].key.toIntOrNull() ?: index
            val offset = blockEnds.getOrElse(block) { blockEnds.last() }.coerceIn(0, bodyView.length())
            layout.getLineBottom(layout.getLineForOffset((offset - 1).coerceAtLeast(0)))
        }
        val anchor = (scrollY - bodyTop()).coerceAtLeast(0)
        val index = ends.indexOfFirst { it > anchor }.takeIf { it >= 0 } ?: end
        val start = ends.getOrElse(index - 1) { 0 }
        val within = (anchor - start).toDouble() / (ends[index] - start).coerceAtLeast(1)
        val complete = scrollY + height - bodyTop() >= ends.last()
        onProgress(ReadingProgressEngine.fraction(units, totalWords, index, within, complete).toFloat())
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
