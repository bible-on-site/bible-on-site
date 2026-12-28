package com.tanah.daily929.dev.search.index

import com.tanah.daily929.dev.content.withTemporaryDirectory
import com.tanah.daily929.dev.reader.perushim.PerushNoteBlobCodec
import com.tanah.daily929.dev.reader.perushim.PerushNoteRecord
import com.tanah.daily929.dev.search.SearchOrdering
import com.tanah.daily929.dev.search.SearchSort
import com.tanah.daily929.dev.search.SearchText
import java.io.File

/**
 * Shared JDBC harness of the search-index integration tests — one isolated
 * engine environment per case: fixture content databases plus the source fake.
 */
internal class SearchIndexTestFixture(val directory: File) {
    /** The working index path of this isolated environment. */
    val indexPath: String = File(directory, "hebrew-search.sqlite").absolutePath

    /** The content-sources fake the engine settles through. */
    val sources = FakeSearchIndexContentSources(directory)
    private val verses = mutableListOf<FixtureVerse>()
    private val sefers = mutableMapOf<Int, Int>()
    private var nextVerseId = 1

    /** Queues one verse row for the next [writeTanah]. */
    fun addVerse(idIgnored: Int, perekId: Int, pasukNumber: Int, text: String, perekSefer: Int = 1) {
        verses += FixtureVerse(nextVerseId++, perekId, pasukNumber, "qri", text)
        sefers[perekId] = perekSefer
    }

    /** Materializes the bundled-scripture fixture database. */
    fun writeTanah(generatedAt: String = SearchIndexFixtures.GENERATED_AT) {
        val file = File(directory, "tanah.sqlite")
        SearchIndexFixtures.createTanahDatabase(file, generatedAt, verses)
        sources.versesPath = file.absolutePath
        sources.seferMap = sefers.toMap()
    }

    /** Materializes the notes-pack metadata shell. */
    fun writeNotes(buildTimestamp: String = SearchIndexFixtures.BUILD_TIMESTAMP) {
        val file = File(directory, "notes.sqlite")
        SearchIndexFixtures.createNotesDatabase(file, buildTimestamp)
        sources.notesPath = file.absolutePath
        sources.notesAvailable = true
    }

    /** The engine under test over this environment. */
    fun engine(): SearchIndexEngine = SearchIndexEngine(
        connectionFactory = JdbcSearchIndexConnection.Factory,
        sources = sources,
        indexPath = indexPath,
    )
}

/** Runs one case inside an isolated temporary engine environment. */
internal fun withSearchIndexFixture(block: (SearchIndexTestFixture) -> Unit) = withTemporaryDirectory { directory ->
    block(SearchIndexTestFixture(directory))
}

/** Encodes one single-record blob the codec reads back — through the real encoder. */
internal fun fixtureNoteBlob(content: String, noteIdx: Int = 0): ByteArray =
    PerushNoteBlobCodec.encode(
        listOf(
            PerushNoteRecord(
                perushId = 7,
                pasuk = 1,
                noteIdx = noteIdx,
                content = content,
            ),
        ),
    )

/** Pasuk-only search with the shared small-query defaults every case uses. */
internal fun SearchIndexEngine.searchVerses(
    query: String,
    books: Set<Int> = setOf(1),
    ordering: SearchOrdering = SearchOrdering(SearchSort.RELEVANCE, emptyMap()),
) = search(query, searchPasuk = true, searchPerush = false, selection = SearchIndexSelection(books, 10, ordering))

/** Perush-only search with the shared small-query defaults every case uses. */
internal fun SearchIndexEngine.searchNotes(
    query: String,
    ordering: SearchOrdering = SearchOrdering(SearchSort.RELEVANCE, emptyMap()),
) = search(query, searchPasuk = false, searchPerush = true, selection = SearchIndexSelection(setOf(1), 10, ordering))

/** The verses fingerprint matching the fixture generation markers. */
internal fun versesFingerprint(): String =
    "v4:${SearchIndexFixtures.GENERATED_AT}:n${SearchText.NORMALIZATION_VERSION}"

/** The notes fingerprint matching the fixture generation markers. */
internal fun notesFingerprint(): String =
    "v4:${SearchIndexFixtures.BUILD_TIMESTAMP}:n${SearchText.NORMALIZATION_VERSION}"

/** Canonical test strings shared across the index cases. */
internal object SearchIndexTestText {
    /** The first verse of the Tanah — the primary haystack text. */
    const val FIRST_VERSE = "בראשית ברא אלהים"

    /** The opening word — the primary needle. */
    const val OPENING_WORD = "בראשית"

    /** A mid-verse needle shared by regeneration and scoped-search cases. */
    const val GOD_WORD = "אלהים"

    /** Placeholder verse text for cases where verses content is irrelevant. */
    const val UNUSED = "unused"

    /** The staged delivered-index file name. */
    const val DELIVERED_FILE = "delivered.sqlite"
}
