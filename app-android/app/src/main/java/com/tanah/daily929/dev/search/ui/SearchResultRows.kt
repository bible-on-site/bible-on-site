package com.tanah.daily929.dev.search.ui

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.search.SearchResult
import java.net.URL
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Result and history list rendering of the search surface — split from the screen shell. */

@Composable
internal fun ResultsList(state: SearchScreenState) {
    val keyboardController = LocalSoftwareKeyboardController.current
    LazyColumn(modifier = Modifier.testTag(SearchAutomation.RESULTS)) {
        items(state.results) { result ->
            ResultRow(result) {
                keyboardController?.hide()
                state.selectResult(result)
            }
        }
        if (state.hasMoreResults) {
            item {
                Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                    TextButton(onClick = state::loadMore, modifier = Modifier.testTag(SearchAutomation.LOAD_MORE)) {
                        Text(SearchCopy.LOAD_MORE)
                    }
                }
            }
        }
    }
}

@Composable
internal fun ResultRow(result: SearchResult, onClick: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.Top,
    ) {
        result.thumbnailUrl?.let { url ->
            // The reference allocates the image column as soon as the result
            // carries a URL, even while bytes load or when the asset is missing.
            // Reserving it prevents rows from shifting sideways when the image arrives.
            Box(modifier = Modifier.size(36.dp)) {
                ResultThumbnail(url)
            }
            Spacer(Modifier.width(12.dp))
        }
        Column(modifier = Modifier.weight(1f)) {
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
}

/** One author thumbnail — loaded off the UI lane, memory-cached, and hidden when the asset is unavailable. */
@Composable
private fun ResultThumbnail(url: String) {
    val bitmap by produceState<Bitmap?>(initialValue = null, url) {
        value = withContext(Dispatchers.IO) { SearchThumbnailCache.load(url) }
    }
    bitmap?.let {
        Image(
            bitmap = it.asImageBitmap(),
            contentDescription = null,
            modifier = Modifier.size(36.dp),
        )
    }
}

/** Small process-local thumbnail cache — rows recur across every search publication. */
internal object SearchThumbnailCache {
    private val bitmaps = object : LruCache<String, Bitmap>(32) {}

    /** Loads [url] as a sampled bitmap; any asset/transport failure degrades to no thumbnail. */
    fun load(url: String): Bitmap? {
        val cached = synchronized(bitmaps) { bitmaps.get(url) }
        val bitmap = cached ?: runCatching { decode(url) }.getOrNull()
        if (cached == null && bitmap != null) {
            synchronized(bitmaps) {
                bitmaps.put(url, bitmap)
            }
        }
        return bitmap
    }

    private fun decode(url: String): Bitmap? {
        // Remote content chooses the thumbnail address, so the scheme is
        // validated before any connection: only http(s) transport may ever
        // open — file, jar and every non-network scheme degrade to no
        // thumbnail exactly like an unavailable asset.
        val connection = URL(url).openConnection() as? java.net.HttpURLConnection ?: return null
        connection.connectTimeout = THUMBNAIL_TIMEOUT_MS
        connection.readTimeout = THUMBNAIL_TIMEOUT_MS
        return connection.getInputStream().use { input ->
            val bytes = input.readBytes()
            val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
            val options = BitmapFactory.Options().apply {
                inSampleSize = SearchThumbnailSampling.sampleSize(
                    bounds.outWidth,
                    bounds.outHeight,
                    THUMBNAIL_TARGET_PX,
                )
            }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
        }
    }

    private const val THUMBNAIL_TIMEOUT_MS = 5_000
    private const val THUMBNAIL_TARGET_PX = 144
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

/** Power-of-two thumbnail decode sampling — pure because host tests pin the edge dimensions. */
internal object SearchThumbnailSampling {
    /** Largest power-of-two sample keeping both dimensions at or above [target]. */
    fun sampleSize(width: Int, height: Int, target: Int): Int {
        var sample = 1
        while (width / (sample * 2) >= target && height / (sample * 2) >= target) {
            sample *= 2
        }
        return sample
    }
}
