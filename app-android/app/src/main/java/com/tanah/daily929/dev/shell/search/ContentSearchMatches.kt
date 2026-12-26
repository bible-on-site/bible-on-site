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
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PesukimLoader
import com.tanah.daily929.dev.reader.perushim.AndroidPerushimEnvironment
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
): ContentSearchMatches {
    val search = remember(catalog) { catalog?.let(::GlobalContentSearch) }
    return ContentSearchMatches(
        rememberVerseMatches(search, phrase, GlobalSearchKind.PASUK in kinds),
        rememberNoteMatches(search, perushim, phrase, GlobalSearchKind.PERUSH in kinds),
    )
}

@Composable
private fun rememberVerseMatches(search: GlobalContentSearch?, phrase: String, enabled: Boolean): ContentSearchResult {
    val context = LocalContext.current.applicationContext
    if (search == null || phrase.isBlank() || !enabled) return ContentSearchResult()
    var result by remember(search, phrase) { mutableStateOf(ContentSearchResult(status = "מחפש בפסוקים...")) }
    LaunchedEffect(search, phrase) {
        delay(SEARCH_DEBOUNCE_MS)
        result = withContext(Dispatchers.IO) { search.findPesukim(phrase, VerseSearchSource(context)::readChapters) }
    }
    return result
}

@Composable
private fun rememberNoteMatches(
    search: GlobalContentSearch?,
    environment: AndroidPerushimEnvironment?,
    phrase: String,
    enabled: Boolean,
): ContentSearchResult {
    val hasQuery = enabled && phrase.isNotBlank()
    if (search == null || environment == null || !hasQuery) return ContentSearchResult()
    var result by remember(search, environment, phrase) {
        mutableStateOf(ContentSearchResult(status = SEARCHING_NOTES))
    }
    LaunchedEffect(search, environment, phrase) {
        val notes = environment.notesService
        val changes = callbackFlow {
            val listener: () -> Unit = { trySend(Unit) }
            notes.events.addOperationCompletedListener(listener)
            trySend(Unit)
            awaitClose { notes.events.removeOperationCompletedListener(listener) }
        }
        val source = CommentarySearchSource(notes::refreshAvailability, environment.catalogService::allPerushim,
            notes::searchChapter) {
            if ('<' in it || '&' in it) Html.fromHtml(it, Html.FROM_HTML_MODE_COMPACT).toString() else it
        }
        changes.collectLatest {
            result = ContentSearchResult(status = SEARCHING_NOTES)
            delay(SEARCH_DEBOUNCE_MS)
            result = withContext(Dispatchers.IO) { search.findPerushim(phrase, source) }
        }
    }
    return result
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

private const val SEARCHING_NOTES = "מחפש בפירושים..."
