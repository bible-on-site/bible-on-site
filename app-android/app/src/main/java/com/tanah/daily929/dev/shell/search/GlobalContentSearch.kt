package com.tanah.daily929.dev.shell.search

import androidx.sqlite.SQLiteException
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.reader.perushim.InvalidPerushNoteBlobException
import com.tanah.daily929.dev.reader.perushim.Perush
import com.tanah.daily929.dev.reader.perushim.PerushNoteRecord
import com.tanah.daily929.dev.reader.perushim.PerushimNotesAvailability
import com.tanah.daily929.dev.reader.perushim.SearchText
import java.io.File
import java.io.IOException
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

internal const val PERUSH_DOWNLOAD_HINT = "לחיפוש בפירושים, הורידו את הפירושים בהגדרות"
private const val NOTES_SEARCH_UNAVAILABLE = "חיפוש פירושים אינו זמין כרגע"

internal data class ContentSearchResult(val hits: List<GlobalSearchHit> = emptyList(), val status: String? = null)

internal class GlobalContentSearch(
    private val catalog: PerekCatalog,
    private val cache: File,
    marker: File,
    private val database: SearchDatabase,
    private val verseFingerprint: String,
) {
    private val delivered = DeliveredNotesSearchIndex(database, cache, marker, verseGate)
    private val cacheRecovery = SearchCacheRecovery(cache)
    private val bodies = NoteBodyCache()

    suspend fun findPesukim(
        phrase: String,
        limit: Int = MAX_LOCAL_SEARCH_RESULTS,
        readChapters: ReadVerseChapters,
    ): ContentSearchResult = searchContent(phrase, "חיפוש פסוקים אינו זמין כרגע", MAX_PASUK_QUOTE_TERMS) { terms ->
        val context = currentCoroutineContext()
        verseGate.withLock {
            cacheRecovery.run {
                database.open(cache, false).use { db ->
                    db.execute("PRAGMA busy_timeout = 5000")
                    db.ensureVerseIndex(verseFingerprint, context, catalog, readChapters)
                    val rows = FtsContentQuery(terms, context).find(db, SearchTable.VERSES, limit)
                    ContentSearchResult(rows.mapNotNull { hit -> hit.text?.let { toHit(hit, it, terms) } })
                }
            }
        }
    }

    suspend fun findPerushim(
        phrase: String,
        notes: CommentarySearchSource,
        limit: Int = MAX_LOCAL_SEARCH_RESULTS,
    ): ContentSearchResult = searchContent(phrase, NOTES_SEARCH_UNAVAILABLE) { terms ->
        val context = currentCoroutineContext()
        noteGate.withLock {
            cacheRecovery.run { findNotes(terms, notes, limit, context) }
        }
    }

    private suspend fun findNotes(
        terms: List<String>,
        notes: CommentarySearchSource,
        limit: Int,
        context: CoroutineContext,
    ): ContentSearchResult = when (notes.availability()) {
        PerushimNotesAvailability.MISSING, PerushimNotesAvailability.REMOVED_BY_USER ->
            ContentSearchResult(status = PERUSH_DOWNLOAD_HINT)
        else -> {
            val fingerprint = notes.fingerprint()
            val layout = fingerprint?.let { delivered.ensure(it, notes.delivery(), context) }
            if (fingerprint == null || layout == null) {
                ContentSearchResult(status = NOTES_SEARCH_UNAVAILABLE)
            } else {
                val commentators = notes.commentators().associateBy { it.id }
                val rows = database.open(cache, true).use { db ->
                    db.execute("PRAGMA busy_timeout = 5000")
                    FtsContentQuery(terms, context).find(db, SearchTable.NOTES, limit, layout == NotesIndexLayout.SLIM,
                        commentators.mapValues { it.value.priority })
                }
                val text = bodies.resolve(fingerprint, rows, notes, context)
                if (notes.fingerprint() != fingerprint) {
                    ContentSearchResult()
                } else {
                    ContentSearchResult(rows.mapNotNull { row ->
                        val commentator = commentators[row.perush] ?: return@mapNotNull null
                        val body = text[row.rowId] ?: return@mapNotNull null
                        toHit(row, body, terms, commentator)
                    })
                }
            }
        }
    }

    private fun toHit(row: FtsHit, body: String, terms: List<String>, commentator: Perush? = null): GlobalSearchHit? {
        val perek = catalog.perekSource(row.perek) ?: return null
        val source = "$perek ${Gematria.toLetters(row.pasuk)}"
        val snippet = searchSnippet(SearchText.normalize(body), terms)
        return GlobalSearchHit(
            title = commentator?.let { "${it.name} - $source" } ?: source,
            subtitle = snippet.first,
            route = ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, row.perek, row.pasuk),
            kind = if (commentator == null) GlobalSearchKind.PASUK else GlobalSearchKind.PERUSH,
            snippetMatch = snippet.second,
        )
    }

    private companion object {
        val verseGate = Mutex()
        val noteGate = Mutex()
    }
}

internal class CommentarySearchSource(
    val availability: () -> PerushimNotesAvailability,
    val fingerprint: () -> String?,
    val delivery: () -> DeliveredSearchIndex?,
    val commentators: () -> List<Perush>,
    val visitChapter: (Int, (PerushNoteRecord) -> Unit) -> Unit,
    val plainText: (String) -> String,
)

private suspend fun searchContent(
    phrase: String,
    errorStatus: String,
    maxTerms: Int = MAX_QUERY_TERMS,
    search: suspend (List<String>) -> ContentSearchResult,
): ContentSearchResult {
    val terms = SearchText.normalize(phrase).split(' ')
    if (terms.first().isEmpty() || terms.size > maxTerms || terms.any { it.length > MAX_TERM_LENGTH }) {
        return ContentSearchResult()
    }
    return try {
        search(terms).also { currentCoroutineContext().ensureActive() }
    } catch (_: SearchSqliteException) {
        ContentSearchResult(status = errorStatus)
    } catch (_: SqliteAccessException) {
        ContentSearchResult(status = errorStatus)
    } catch (_: SQLiteException) {
        ContentSearchResult(status = errorStatus)
    } catch (_: InvalidPerushNoteBlobException) {
        ContentSearchResult(status = errorStatus)
    } catch (_: IOException) {
        ContentSearchResult(status = errorStatus)
    }
}

private fun searchSnippet(text: String, terms: List<String>): Pair<String, IntRange?> {
    val candidates = listOf(terms.joinToString(" ")) + terms
    val match = candidates.firstNotNullOfOrNull { term ->
        val offset = text.indexOf(term)
        if (offset < 0) null else offset until offset + term.length
    }
    if (match == null) return (text.take(SNIPPET_CONTEXT) + if (text.length > SNIPPET_CONTEXT) "…" else "") to null
    val start = (match.first - SNIPPET_CONTEXT).coerceAtLeast(0)
    val end = (match.last + 1 + SNIPPET_CONTEXT).coerceAtMost(text.length)
    val lead = if (start > 0) "…" else ""
    val tail = if (end < text.length) "…" else ""
    val offset = lead.length - start
    return (lead + text.substring(start, end) + tail) to (match.first + offset..match.last + offset)
}

private const val SNIPPET_CONTEXT = 55
internal const val MAX_QUERY_TERMS = 16
private const val MAX_PASUK_QUOTE_TERMS = 64
private const val MAX_TERM_LENGTH = 64
