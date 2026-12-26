package com.tanah.daily929.dev.shell.search

import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.reader.data.Pasuk
import com.tanah.daily929.dev.reader.data.PasukSegment
import com.tanah.daily929.dev.reader.data.PesukimLoader
import com.tanah.daily929.dev.reader.perushim.InvalidPerushNoteBlobException
import com.tanah.daily929.dev.reader.perushim.Perush
import com.tanah.daily929.dev.reader.perushim.PerushNoteRecord
import com.tanah.daily929.dev.reader.perushim.PerushimNotesAvailability
import com.tanah.daily929.dev.reader.perushim.SearchText
import java.util.PriorityQueue
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

internal const val PERUSH_DOWNLOAD_HINT = "לחיפוש בפירושים, הורידו את הפירושים בהגדרות"

internal data class ContentSearchResult(val hits: List<GlobalSearchHit> = emptyList(), val status: String? = null)

internal class GlobalContentSearch(private val catalog: PerekCatalog) {
    private val perekIds = catalog.perakim.keys.sorted()
    private val verseLock = Mutex()
    private var verses: List<SearchDocument>? = null

    suspend fun findPesukim(
        phrase: String,
        readChapters: (List<Int>, (List<Pasuk>) -> Unit) -> Unit,
    ): ContentSearchResult =
        searchContent(phrase, "חיפוש פסוקים אינו זמין כרגע") { query ->
            val context = currentCoroutineContext()
            val documents = verseLock.withLock {
                verses ?: buildList {
                    readChapters(perekIds) { chapter ->
                        context.ensureActive()
                        chapter.forEach { add(it.toSearchDocument()) }
                    }
                }.also { verses = it }
            }
            val best = RankedContentHits()
            for (document in documents) {
                context.ensureActive()
                best.addVerse(document, query)
            }
            ContentSearchResult(best.hits(::toHit))
        }

    suspend fun findPerushim(phrase: String, notes: CommentarySearchSource): ContentSearchResult =
        searchContent(phrase, "חיפוש פירושים אינו זמין כרגע") { query ->
            val context = currentCoroutineContext()
            val availability = notes.availability()
            if (availability == PerushimNotesAvailability.MISSING ||
                availability == PerushimNotesAvailability.REMOVED_BY_USER
            ) {
                ContentSearchResult(status = PERUSH_DOWNLOAD_HINT)
            } else {
                val commentators = notes.commentators().associateBy { it.id }
                val best = RankedContentHits()
                for (perekId in perekIds) {
                    context.ensureActive()
                    notes.visitChapter(perekId) { note ->
                        context.ensureActive()
                        best.addNote(perekId, note, commentators[note.perushId], query, notes.plainText)
                    }
                }
                ContentSearchResult(best.hits(::toHit))
            }
        }

    private fun toHit(document: SearchDocument, match: ContentMatch): GlobalSearchHit {
        val source = "${catalog.perekSource(document.perekId)} ${Gematria.toLetters(document.pasuk)}"
        val snippet = match.snippet(document.text)
        return GlobalSearchHit(
            title = document.commentator?.let { "${it.name} - $source" } ?: source,
            subtitle = snippet.first,
            route = ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, document.perekId, document.pasuk),
            kind = if (document.commentator == null) GlobalSearchKind.PASUK else GlobalSearchKind.PERUSH,
            snippetMatch = snippet.second,
        )
    }
}

internal class CommentarySearchSource(
    val availability: () -> PerushimNotesAvailability,
    val commentators: () -> List<Perush>,
    val visitChapter: (Int, (PerushNoteRecord) -> Unit) -> Unit,
    val plainText: (String) -> String,
)

private suspend fun searchContent(
    phrase: String,
    errorStatus: String,
    search: suspend (ContentQuery) -> ContentSearchResult,
): ContentSearchResult {
    val query = SearchText.normalize(phrase)
    return if (query.isEmpty()) {
        ContentSearchResult()
    } else {
        try {
            search(ContentQuery(query))
        } catch (_: SqliteAccessException) {
            ContentSearchResult(status = errorStatus)
        } catch (_: InvalidPerushNoteBlobException) {
            ContentSearchResult(status = errorStatus)
        }
    }
}

private data class SearchDocument(
    val perekId: Int,
    val pasuk: Int,
    val text: String,
    val commentator: Perush? = null,
    val noteIndex: Int = 0,
    val qriText: String? = null,
)

private fun Pasuk.toSearchDocument(): SearchDocument {
    val hasVariants = segments.any { it.type == PasukSegment.Type.KTIV || it.isQriDifferentThanKtiv }
    if (!hasVariants) return SearchDocument(perekId, pasukNum, SearchText.normalize(text))
    return SearchDocument(
        perekId, pasukNum, variantText { !it.isQriDifferentThanKtiv },
        qriText = variantText { it.type != PasukSegment.Type.KTIV },
    )
}

private fun Pasuk.variantText(include: (PasukSegment) -> Boolean): String = SearchText.normalize(buildString {
    for (segment in segments) {
        if (include(segment)) PesukimLoader.appendSegmentText(this, segment.type, segment.value)
    }
})

private class RankedContentHits {
    private data class Candidate(val document: SearchDocument, val match: ContentMatch)

    private val order = compareBy<Candidate>(
        { it.match.rank }, { it.document.commentator?.priority ?: 0 }, { it.document.perekId },
        { it.document.pasuk }, { it.document.noteIndex }, { it.document.commentator?.id ?: 0 },
    )
    private val best = PriorityQueue(order.reversed())

    private fun add(document: SearchDocument, match: ContentMatch) {
        val candidate = Candidate(document, match)
        if (best.size < MAX_LOCAL_SEARCH_RESULTS) {
            best.add(candidate)
        } else if (order.compare(candidate, best.element()) < 0) {
            best.poll()
            best.add(candidate)
        }
    }

    fun addVerse(document: SearchDocument, query: ContentQuery) {
        val written = query.match(document.text)
        val readText = document.qriText
        val read = readText?.let(query::match)?.takeIf { written == null || it.rank < written.rank }
        if (readText != null && read != null) {
            add(document.copy(text = readText), read)
        } else if (written != null) {
            add(document, written)
        }
    }

    fun addNote(
        perekId: Int,
        note: PerushNoteRecord,
        commentator: Perush?,
        query: ContentQuery,
        plainText: (String) -> String,
    ) {
        if (commentator != null) {
            val text = SearchText.normalize(plainText(note.content))
            query.match(text)?.let { add(SearchDocument(perekId, note.pasuk, text, commentator, note.noteIdx), it) }
        }
    }

    fun hits(convert: (SearchDocument, ContentMatch) -> GlobalSearchHit): List<GlobalSearchHit> =
        best.sortedWith(order).map { convert(it.document, it.match) }
}

private enum class ContentRank { PHRASE, WORDS, PREFIXES, SUBSTRINGS }

private class ContentQuery(private val phrase: String) {
    private val tokens = phrase.split(' ')
    private val remainingTokens = tokens.drop(1)

    fun match(text: String): ContentMatch? =
        text.findTerm(phrase, whole = true)?.let { ContentMatch(ContentRank.PHRASE, it, phrase.length) }
            ?: matchTokens(text, ContentRank.WORDS)
            ?: matchTokens(text, ContentRank.PREFIXES)
            ?: matchTokens(text, ContentRank.SUBSTRINGS)

    private fun matchTokens(text: String, rank: ContentRank): ContentMatch? {
        val first = tokens.first()
        val offset = findToken(text, first, rank)
        return if (offset != null && remainingTokens.all { findToken(text, it, rank) != null }) {
            ContentMatch(rank, offset, first.length)
        } else {
            null
        }
    }

    private fun findToken(text: String, token: String, rank: ContentRank): Int? = when (rank) {
        ContentRank.PHRASE, ContentRank.WORDS -> text.findTerm(token, whole = true)
        ContentRank.PREFIXES -> text.findTerm(token, whole = false)
        ContentRank.SUBSTRINGS -> text.indexOf(token).takeIf { it >= 0 }
    }

    private fun String.findTerm(term: String, whole: Boolean): Int? {
        var at = indexOf(term)
        while (at >= 0) {
            val end = at + term.length
            val startsWord = at == 0 || this[at - 1] == ' '
            val endsWord = end == length || this[end] == ' '
            if (startsWord && (!whole || endsWord)) return at
            at = indexOf(term, at + 1)
        }
        return null
    }
}

private data class ContentMatch(val rank: ContentRank, val offset: Int, val length: Int) {
    fun snippet(text: String): Pair<String, IntRange> {
        val start = (offset - SNIPPET_CONTEXT).coerceAtLeast(0)
        val end = (offset + length + SNIPPET_CONTEXT).coerceAtMost(text.length)
        val lead = if (start > 0) "…" else ""
        val tail = if (end < text.length) "…" else ""
        val matchStart = lead.length + offset - start
        return (lead + text.substring(start, end) + tail) to (matchStart until matchStart + length)
    }
}

private const val SNIPPET_CONTEXT = 55
