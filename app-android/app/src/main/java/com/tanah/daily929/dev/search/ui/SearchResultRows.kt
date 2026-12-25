package com.tanah.daily929.dev.search.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.search.SearchResult

/** Result and history list rendering of the search surface — split from the screen shell. */

@Composable
internal fun ResultsList(state: SearchScreenState) {
    LazyColumn(modifier = Modifier.testTag(SearchAutomation.RESULTS)) {
        items(state.results) { result ->
            ResultRow(result) { state.selectResult(result) }
        }
    }
}

@Composable
internal fun ResultRow(result: SearchResult, onClick: () -> Unit) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 12.dp),
    ) {
        Text(
            result.category,
            fontSize = 11.sp,
            color = MaterialTheme.colorScheme.primary,
        )
        Text(
            result.title,
            fontSize = 16.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.testTag(SearchAutomation.RESULT_TITLE),
        )
        if (result.subtitleHtml.isNotEmpty()) {
            Text(
                snippetAnnotatedString(result.subtitleHtml),
                fontSize = 14.sp,
                maxLines = 3,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        result.readingTimeBadge?.let { badge ->
            Text(
                badge,
                fontSize = 11.sp,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.testTag(SearchAutomation.RESULT_BADGE),
            )
        }
        Spacer(Modifier.height(8.dp))
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
    }
}

/**
 * Converts the snippet's `<b>`-only HTML into an annotated string — the
 * snippet builder emits exactly bold markers around matched terms, nothing
 * else, so a full HTML renderer would be dead weight here.
 */
internal fun snippetAnnotatedString(html: String): AnnotatedString = buildAnnotatedString {
    var index = 0
    var bold = false
    while (index < html.length) {
        val openB = html.indexOf("<b>", index)
        val closeB = html.indexOf("</b>", index)
        val nextTag = when {
            openB == -1 && closeB == -1 -> -1
            openB == -1 -> closeB
            closeB == -1 -> openB
            else -> minOf(openB, closeB)
        }
        val end = if (nextTag == -1) html.length else nextTag
        val text = html.substring(index, end)
        if (text.isNotEmpty()) {
            if (bold) {
                withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(unescape(text)) }
            } else {
                append(unescape(text))
            }
        }
        if (nextTag == -1) {
            break
        }
        bold = nextTag == openB
        index = nextTag + if (bold) OPEN_TAG_LENGTH else CLOSE_TAG_LENGTH
    }
}

/** `<b>` length — the snippet marker widths of the annotated-string conversion. */
private const val OPEN_TAG_LENGTH = 3

/** `</b>` length. */
private const val CLOSE_TAG_LENGTH = 4

private fun unescape(text: String): String = text
    .replace("&lt;", "<")
    .replace("&gt;", ">")
    .replace("&quot;", "\"")
    .replace("&#39;", "'")
    .replace("&amp;", "&")
