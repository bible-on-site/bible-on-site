package com.tanah.daily929.dev.shell.search

import android.content.Context
import android.text.Html
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import com.tanah.daily929.dev.BuildConfig
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.content.AndroidContentDatabaseFactory
import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.content.ContentDatabaseOpenResult
import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.migration.LegacyDownloadedContentReferences
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PesukimLoader
import com.tanah.daily929.dev.reader.perushim.AndroidPerushimEnvironment
import java.io.File
import java.io.FileNotFoundException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.withContext

internal class ContentSearchMatches(val verses: ContentSearchResult, val notes: ContentSearchResult)

@Composable
internal fun rememberContentSearchMatches(
    catalog: PerekCatalog?,
    perushim: AndroidPerushimEnvironment?,
    phrase: String,
    kinds: Set<GlobalSearchKind>,
    limit: Int,
): ContentSearchMatches {
    val context = LocalContext.current.applicationContext
    val search = remember(context, catalog) {
        catalog?.let {
            val cacheName = LegacyDownloadedContentReferences.SEARCH_INDEX_CACHE_NAME
            GlobalContentSearch(
                it, File(context.cacheDir, cacheName), File(context.filesDir, "$cacheName.delivered-fat"),
                AndroidSearchDatabase, "android-variants-1:${BuildConfig.VERSION_NAME}:${BuildConfig.VERSION_CODE}",
            )
        }
    }
    return ContentSearchMatches(
        rememberVerseMatches(search, phrase, GlobalSearchKind.PASUK in kinds, limit),
        rememberNoteMatches(search, perushim, phrase, GlobalSearchKind.PERUSH in kinds, limit),
    )
}

@Composable
private fun rememberVerseMatches(
    search: GlobalContentSearch?,
    phrase: String,
    enabled: Boolean,
    limit: Int,
): ContentSearchResult {
    val context = LocalContext.current.applicationContext
    if (search == null || phrase.isBlank() || !enabled) return ContentSearchResult()
    var result by remember(search, phrase) { mutableStateOf(ContentSearchResult(status = SEARCHING_VERSES)) }
    LaunchedEffect(search, phrase, limit) {
        result = result.loading(SEARCHING_VERSES)
        delay(SEARCH_DEBOUNCE_MS)
        result = withContext(Dispatchers.IO) {
            search.findPesukim(phrase, limit, VerseSearchSource(context)::readChapters)
        }
    }
    return result
}

@Composable
private fun rememberNoteMatches(
    search: GlobalContentSearch?,
    environment: AndroidPerushimEnvironment?,
    phrase: String,
    enabled: Boolean,
    limit: Int,
): ContentSearchResult {
    val context = LocalContext.current.applicationContext
    val hasQuery = enabled && phrase.isNotBlank()
    if (search == null || environment == null || !hasQuery) return ContentSearchResult()
    var result by remember(search, environment, phrase) {
        mutableStateOf(ContentSearchResult(status = SEARCHING_NOTES))
    }
    LaunchedEffect(search, environment, phrase, limit) {
        val notes = environment.notesService
        val changes = callbackFlow {
            trySend(false)
            val listener: () -> Unit = { trySend(true) }
            notes.events.addOperationCompletedListener(listener)
            awaitClose { notes.events.removeOperationCompletedListener(listener) }
        }
        val source = CommentarySearchSource(
            notes::refreshAvailability, { notes.searchIndexFingerprint }, { deliveredSearchIndex(context) },
            environment.catalogService::allPerushim, notes::searchChapter,
        ) {
            if ('<' in it || '&' in it) Html.fromHtml(it, Html.FROM_HTML_MODE_COMPACT).toString() else it
        }
        changes.collectLatest { packChanged ->
            result = result.loading(SEARCHING_NOTES, resetHits = packChanged)
            delay(SEARCH_DEBOUNCE_MS)
            result = withContext(Dispatchers.IO) { search.findPerushim(phrase, source, limit) }
        }
    }
    return result
}

private fun deliveredSearchIndex(context: Context): DeliveredSearchIndex? {
    val name = LegacyDownloadedContentReferences.NOTES_SEARCH_INDEX_STAGED_NAME
    val file = File(context.filesDir, name)
    if (file.isFile) return DeliveredSearchIndex(file.length(), file::inputStream)
    return try {
        val length = context.assets.openFd(name).use { it.length }
        DeliveredSearchIndex(length) { context.assets.open(name) }
    } catch (_: FileNotFoundException) {
        null
    }
}

private class VerseSearchSource(context: Context) {
    private val bundled = AndroidContentDatabaseFactory.create(
        context,
        BundledContentDatabaseContracts.TANAH_VIEW,
        "${BuildConfig.VERSION_NAME}+${BuildConfig.VERSION_CODE}",
    )

    fun readChapters(perekIds: List<Int>, visit: (List<Pasuk>) -> Unit) {
        when (val opened = bundled.open()) {
            is ContentDatabaseOpenResult.Ready -> opened.database.use { database ->
                for (id in perekIds) visit(PesukimLoader.load(database, id))
            }
            is ContentDatabaseOpenResult.Unavailable -> throw SqliteAccessException(
                opened.detail, IllegalStateException(opened.reason.name),
            )
        }
    }
}

internal fun ContentSearchResult.loading(status: String, resetHits: Boolean = false) =
    ContentSearchResult(if (resetHits) emptyList() else hits, status)

private const val SEARCHING_VERSES = "מחפש בפסוקים..."
private const val SEARCHING_NOTES = "מחפש בפירושים..."
