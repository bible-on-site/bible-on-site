package com.tanah.daily929.dev.articles.ui

import android.text.Html
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.articles.ArticleListPolicy
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.ReaderAuthor
import com.tanah.daily929.dev.reader.ui.readerWheelOverflow
import com.tanah.daily929.dev.search.SearchText
import com.tanah.daily929.dev.shell.automationResourceId

@Composable
internal fun ArticleListScreen(
    route: ShellRoute.ArticleList,
    data: ArticleListData,
    actions: ArticleListActions,
    modifier: Modifier = Modifier,
    onWheelOverflow: ((Int) -> Boolean)? = null,
) {
    val snapshot = data.snapshot
    val loading = data.loading
    val dates = data.dates
    val reader = actions.back == null
    var query by rememberSaveable(route.perekId, route.authorId) { mutableStateOf("") }
    val authors = snapshot?.authors.orEmpty().associateBy { it.id }
    val authorName = authors[route.authorId]?.name
    ArticleListAnalytics(route, data, actions, authorName, reader)
    val all = snapshot?.let { ArticleListPolicy.groups(it, route.perekId, route.authorId, dates) }.orEmpty()
    val phrase = SearchText.normalize(query)
    val matching = matchingArticleGroups(all, phrase, authors)
    Column(modifier.fillMaxSize().then(if (reader) Modifier.automationResourceId("ReaderArticlesView") else Modifier)) {
        actions.back?.let { back ->
            val author = authors[route.authorId]
            val leading: (@Composable () -> Unit)? =
                if (author == null) null else { { AuthorPortrait(author, 48.dp) } }
            ArticleTopBar(
                author?.name ?: "מאמרים", "ArticlesNavigationButton", back,
                leadingContent = leading,
            )
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp)
                    .automationResourceId("ArticlesSearchInput"),
                textStyle = MaterialTheme.typography.bodyLarge,
                label = { Text("חיפוש מאמרים") },
                leadingIcon = {
                    Text("⌕", Modifier.automationResourceId("ArticlesToolbarPill"), fontFamily = FontFamily.Default)
                },
                trailingIcon = {
                    if (query.isNotEmpty()) TextButton(
                        onClick = { query = "" },
                        modifier = Modifier.automationResourceId("ClearArticlesSearchButton"),
                    ) { Text("נקה") }
                },
                singleLine = true,
            )
        }
        when {
            snapshot == null && loading -> CircularProgressIndicator(Modifier.padding(16.dp))
            snapshot == null -> ArticleLoadFailure("לא ניתן לטעון את המאמרים", actions.retry)
            matching.isEmpty() -> Text("לא נמצאו מאמרים", Modifier.padding(16.dp))
            else -> ArticleRows(matching, authors, actions, onWheelOverflow)
        }
    }
}

private fun matchingArticleGroups(
    groups: List<ArticleListPolicy.Group>,
    phrase: String,
    authors: Map<Int, ReaderAuthor>,
) = groups.map { group ->
    group.copy(articles = group.articles.filter { article -> articleMatches(article, phrase, authors) })
}.filter { it.articles.isNotEmpty() }

private fun articleMatches(
    article: GetStarterOperation.StarterArticle,
    phrase: String,
    authors: Map<Int, ReaderAuthor>,
): Boolean {
    if (phrase.isBlank()) return true
    val searchable = listOfNotNull(article.name, articlePreview(article.abstract), authors[article.authorId]?.name)
    return SearchText.normalize(searchable.joinToString(" ")).contains(phrase, ignoreCase = true)
}

@Composable
private fun ArticleRows(
    groups: List<ArticleListPolicy.Group>,
    authors: Map<Int, ReaderAuthor>,
    actions: ArticleListActions,
    onWheelOverflow: ((Int) -> Boolean)?,
) {
    val state = rememberLazyListState()
    val modifier = Modifier.fillMaxSize().automationResourceId("ArticlesCollectionView")
    LazyColumn(
        modifier = if (onWheelOverflow == null) modifier else modifier.readerWheelOverflow(
            canScroll = { if (it > 0) state.canScrollForward else state.canScrollBackward },
            onOverflow = onWheelOverflow,
        ),
        state = state,
    ) {
        groups.forEach { group ->
            val title = if (group.further) "לקריאה נוספת" else group.perekId?.let(actions.source)
            title?.let { source ->
                item { Text(source, Modifier.padding(16.dp), style = MaterialTheme.typography.titleMedium) }
            }
            items(group.articles, key = { it.id }) { article ->
                ArticleRow(article, authors[article.authorId], actions)
            }
        }
    }
}

@Composable
internal fun ArticleRow(
    article: GetStarterOperation.StarterArticle,
    author: ReaderAuthor?,
    actions: ArticleListActions,
) {
    Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp)) {
        Column(Modifier.fillMaxWidth().clickable {
            actions.openDetail(ShellRoute.ArticleDetail(article.id, article.perekId))
        }) {
            Text(article.name, style = MaterialTheme.typography.titleLarge)
            actions.source(article.perekId)?.let { Text(it, Modifier.automationResourceId("AuthorArticlePerekSource")) }
            articlePreview(article.abstract).takeIf { it.isNotBlank() }?.let {
                Text(it, Modifier.automationResourceId("AuthorArticlePreview"), maxLines = 3)
            }
            articleReadingTimeLabel(article.readingMetric)?.let {
                Text(it, Modifier.automationResourceId("ArticleReadingTimeBadge"))
            }
            if (article.coverageVerified && article.coveringSources.isNotEmpty()) {
                Text(article.coveringSources.joinToString(", ") { source ->
                    listOfNotNull(actions.source(source.perekId), source.pasuk.toString()).joinToString(" ")
                })
            }
        }
        if (author != null) AuthorPortraitButton(author, actions.openAuthor)
    }
}

internal fun articlePreview(html: String?): String = Html.fromHtml(
    html.orEmpty().replaceFirst(LEADING_HEADING, ""),
    Html.FROM_HTML_MODE_COMPACT,
).toString().trim()

private val LEADING_HEADING = Regex(
    """^\s*<h1\b[^>]*>.*?</h1>""",
    setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL),
)

@Composable
internal fun ArticleTopBar(
    title: String,
    automationId: String,
    back: () -> Unit,
    share: (() -> Unit)? = null,
    leadingContent: (@Composable () -> Unit)? = null,
) {
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
        TextButton(onClick = back, modifier = Modifier.automationResourceId(automationId, "חזרה")) {
            Text("→", fontFamily = FontFamily.Default)
        }
        if (leadingContent != null) {
            leadingContent()
            Spacer(Modifier.width(8.dp))
        }
        Text(title, Modifier.weight(1f), style = MaterialTheme.typography.titleLarge, maxLines = 2)
        if (share != null) TextButton(onClick = share) { Text("שתף") }
    }
}

@Composable
internal fun ArticleLoadFailure(message: String, retry: () -> Unit) {
    Row(Modifier.padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(message, Modifier.weight(1f))
        TextButton(onClick = retry) { Text("נסה שוב") }
    }
}
