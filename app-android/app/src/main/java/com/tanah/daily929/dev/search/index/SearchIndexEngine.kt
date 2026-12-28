package com.tanah.daily929.dev.search.index

import com.tanah.daily929.dev.search.SearchContentScope
import com.tanah.daily929.dev.search.SearchOrdering
import com.tanah.daily929.dev.search.SearchSort
import com.tanah.daily929.dev.search.SearchText
import java.io.File
import java.io.IOException
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * The disposable derived FTS5 index engine — the exact semantic port of the
 * reference `SearchIndexService` with one deliberate structural deviation:
 * the reference serializes through sqlite-net's pooled write connection with
 * per-table semaphore gates; this port keeps the same per-table lock ordering
 * (`notes` before `verses` whenever both are taken) over plain reentrant
 * locks because the engine is synchronous and its caller already owns the
 * worker lane. Every cross-table operation still observes the documented
 * lock order, so the adoption swap can never interleave with a verses build.
 *
 * The content databases stay read-only; the index lives in the cache
 * directory and may be evicted at any time — every search revalidates
 * fingerprints lazily.
 */
class SearchIndexEngine(
    /** Opens SQLite connections — the platform edge. */
    private val connectionFactory: SearchIndexConnectionFactory,
    /** Content-database access the engine needs — verses source, notes pack, staged delivery. */
    private val sources: SearchIndexContentSources,
    /** Filesystem path of the working index inside the cache directory. */
    private val indexPath: String,
) {
    private val versesGate = ReentrantLock()
    private val notesGate = ReentrantLock()
    private val stateLock = ReentrantLock()

    /** In-memory echo of the published fingerprints — avoids repeated metadata reads. */
    private val ready = mutableMapOf<String, String>()

    /** Slim-vs-fat layout of the adopted notes table; null until sniffed. */
    private var notesDocumentsCarryText: Boolean? = null

    /** Whether the notes index matches the installed pack generation — the settings surface reads this. */
    @Volatile
    var commentaryAvailable: Boolean = false
        private set

    /** Slim hit-body resolution — recreated by tests that isolate cache behavior. */
    private val settler = Settler()
    private val bodyResolver = NoteBodyResolver(sources::loadNoteBlobs)
    private val cacheRecovery = SearchIndexCacheRecovery(indexPath, ::close, ::resetReadiness)
    private val querier = Querier()

    /** Opens the working index, sweeping superseded layouts exactly like the reference. */
    private fun openIndex(): SearchIndexConnection {
        deleteObsoleteCaches()
        val connection = connectionFactory.open(indexPath)
        // A schema probe of a corrupt file throws before the connection
        // publishes — release it here or the recovery delete meets a live
        // file handle, exactly the reference close-before-delete ordering.
        return runCatching { openIndexSchema(connection) }
            .onFailure { connection.close() }
            .getOrThrow()
    }

    /** Schema probing and layout sweeping of one freshly opened index connection. */
    private fun openIndexSchema(connection: SearchIndexConnection): SearchIndexConnection {
        if (SearchIndexSchema.hasLegacyContentTables(connection)) {
            // Defensive SQLite can forbid dropping the old _content tables —
            // replace this derived cache before any import or query uses it.
            connection.close()
            File(indexPath).delete()
            val reopened = connectionFactory.open(indexPath)
            SearchIndexSchema.openIndex(reopened)
            return reopened
        }
        SearchIndexSchema.openIndex(connection)
        return connection
    }

    /**
     * Removes the superseded v1 cache file and any interrupted atomic-replace
     * leftovers next to the working index.
     */
    private fun deleteObsoleteCaches() {
        try {
            val directory = File(indexPath).parentFile ?: return
            val legacy = File(directory, "hebrew-search-v1.sqlite")
            for (suffix in listOf("", "-wal", "-shm")) {
                File(legacy.path + suffix).delete()
            }
            directory.listFiles { file ->
                file.name.startsWith(File(indexPath).name + ".") && file.name.endsWith(".tmp")
            }
                ?.forEach { it.delete() }
        } catch (ex: SecurityException) {
            System.err.println("Failed to sweep obsolete search-index files: ${ex.message}")
        }
    }

    /**
     * Runs one search with corrupt-cache recovery: a storage failure of the
     * disposable index deletes the derived files exactly like the reference's
     * cache recovery and retries once against a clean rebuild. Cancellation
     * is not storage failure and propagates untouched.
     */
    fun search(
        query: String,
        searchPasuk: Boolean,
        searchPerush: Boolean,
        selection: SearchIndexSelection,
        isCancelled: () -> Boolean = { false },
    ): List<SearchIndexHit> = cacheRecovery.run {
        querier.run(query, searchPasuk, searchPerush, selection, isCancelled)
    }

    /** The tiered query half of the pipeline — settle-gated reads over the shared connection. */
    private inner class Querier {
        /**
         * Runs one search over the requested content tables — the exact tiered
         * pipeline of the reference: phrase, exact words, prefixes, and the
         * spelling-tolerant fallback that only runs when direct matches found
         * nothing. Results merge across tables, distinct per row identity,
         * ordered by generation or score and capped by [limit].
         */
        fun run(
            query: String,
            searchPasuk: Boolean,
            searchPerush: Boolean,
            selection: SearchIndexSelection,
            isCancelled: () -> Boolean = { false },
        ): List<SearchIndexHit> {
            val terms = SearchText.tokens(query)
            if (!SearchIndexQueries.termsAcceptable(terms) || selection.books.isEmpty()) {
                return emptyList()
            }
            val limit = selection.limit.coerceIn(SearchIndexQueries.MIN_LIMIT, SearchIndexQueries.MAX_LIMIT)
            val prepared = SearchIndexSelection(
                books = selection.books,
                limit = limit,
                ordering = selection.ordering,
                contentScope = selection.contentScope,
                firstPageLimit = selection.firstPageLimit.coerceIn(SearchIndexQueries.MIN_LIMIT, limit),
            )
            val normalizedQuery = SearchText.normalize(query)
            val hits = mutableListOf<SearchIndexHit>()
            for ((table, active) in listOf(
                SearchIndexSchema.TABLE_VERSES to searchPasuk,
                SearchIndexSchema.TABLE_NOTES to searchPerush,
            )) {
                if (active) {
                    if (isCancelled()) {
                        throw SearchIndexCancellation
                    }
                    hits += searchOneTable(table, terms, normalizedQuery, prepared, isCancelled)
                }
            }
            if (isCancelled()) {
                throw SearchIndexCancellation
            }
            return (if (prepared.ordering.sort == SearchSort.GENERATION) {
                hits.sortedWith(
                    compareBy(
                        { it.isAdditionalTier },
                        { prepared.ordering.yearFor(it.perushId) },
                        { it.perekId },
                        { it.pasukNumber },
                    ),
                )
            } else {
                hits.sortedByDescending { it.score }
            }).take(prepared.limit)
        }

        /**
         * One table's share of the search — settle, query under the gate, resolve
         * slim note bodies and score. An unready table contributes no hits.
         */
        private fun searchOneTable(
            table: String,
            terms: List<String>,
            normalizedQuery: String,
            selection: SearchIndexSelection,
            isCancelled: () -> Boolean,
        ): List<SearchIndexHit> {
            settler.ensureTable(table, isCancelled)
            val gate = gateOf(table)
            gate.lock()
            try {
                val generation = stateLock.withLock { ready[table] } ?: return emptyList()
                val (rows, additionalTierStart) = queryTableRows(table, terms, selection, isCancelled)
                val slimNotes =
                    table == SearchIndexSchema.TABLE_NOTES && stateLock.withLock { notesDocumentsCarryText } == false
                if (slimNotes) {
                    bodyResolver.resolve(rows, generation, isCancelled)
                }
                return rows.mapIndexedNotNull { index, row ->
                    // An indexed identity missing from the blob means a corrupt pack.
                    if (slimNotes && row.body.isEmpty()) null else SearchIndexHit(
                        isCommentary = table == SearchIndexSchema.TABLE_NOTES,
                        row = row,
                        score = SearchText.scoreNormalized(row.body, normalizedQuery),
                        isAdditionalTier = index >= additionalTierStart,
                    )
                }
            } finally {
                gate.unlock()
            }
        }

        private fun queryTableRows(
            table: String,
            terms: List<String>,
            selection: SearchIndexSelection,
            isCancelled: () -> Boolean,
        ): Pair<MutableList<SearchIndexHitRow>, Int> {
            val slimNotes = stateLock.withLock { notesDocumentsCarryText } == false
            val rows = mutableListOf<SearchIndexHitRow>()
            val connection = sharedConnection()
            var additionalTierStart = Int.MAX_VALUE
            fun merge(extra: List<SearchIndexHitRow>) {
                val seen = rows.map { it.rowId }.toHashSet()
                rows += extra.filter { it.rowId !in seen }
            }
            fun runTier(match: String) {
                if (rows.size >= selection.firstPageLimit) {
                    additionalTierStart = minOf(additionalTierStart, rows.size)
                }
                merge(
                    SearchIndexRowQueries.queryRows(connection, table, match, selection, slimNotes),
                )
            }
            runTier(SearchIndexQueries.phraseMatch(terms))
            if (rows.size < selection.limit) {
                runTier(SearchIndexQueries.exactWordsMatch(terms))
            }
            if (rows.size < selection.limit) {
                runTier(SearchIndexQueries.prefixMatch(terms))
            }
            // Spelling tolerance is a fallback. Do not hold direct matches behind
            // a full vocabulary scan to fill unused result slots.
            if (rows.isEmpty()) {
                val fuzzy = SearchIndexQueries.fuzzyMatch(connection, table, terms, isCancelled)
                merge(
                    SearchIndexRowQueries.queryRows(connection, table, fuzzy, selection, slimNotes),
                )
            }
            return rows to additionalTierStart
        }
    }
    // -- Connection management ------------------------------------------------

    private val connectionLock = ReentrantLock()
    private var sharedIndex: SearchIndexConnection? = null

    /** The lazily opened working-index connection — recreated after every swap. */
    private fun sharedConnection(): SearchIndexConnection = connectionLock.withLock {
        sharedIndex ?: openIndex().also { sharedIndex = it }
    }

    /** Rebinds the working connection after a whole-file adoption swap. */
    private fun rebindConnection(reopened: SearchIndexConnection) = connectionLock.withLock {
        sharedIndex = reopened
    }

    private fun gateOf(table: String): ReentrantLock =
        if (table == SearchIndexSchema.TABLE_NOTES) notesGate else versesGate

    // -- Ensure / adoption orchestration --------------------------------------

    /**
     * Runs the commentary-index check a commentary search makes, once, so the
     * settings surface can offer a pack refresh for a stale index before any
     * search ran.
     */
    fun checkCommentaryIndex(isCancelled: () -> Boolean): Boolean = cacheRecovery.run {
        settler.ensureTable(SearchIndexSchema.TABLE_NOTES, isCancelled)
        commentaryAvailable
    }

    /**
     * The settle half of the engine — delivered-index adoption, device builds
     * and fingerprint validation behind one per-table entry point. Extracted
     * as its own collaborator because the adoption choreography is the most
     * intricate logic of the index contract.
     */
    private inner class Settler {
        /**
         * Settles [table]'s index against the installed content generation:
         * adoption first, device build for verses, fingerprint validation always.
         */
        fun ensureTable(table: String, isCancelled: () -> Boolean) {
            // The delivered DB includes both indexes. Adopt before building
            // verses, preserving the notes -> verses lock order used below.
            val (stagedIndex, notesSettled) = if (table == SearchIndexSchema.TABLE_VERSES) {
                probeStagedIndex()
            } else {
                null to true
            }
            val gate = gateOf(table)
            gate.lock()
            try {
                if (table == SearchIndexSchema.TABLE_VERSES) {
                    ensureVerses(stagedIndex, notesSettled, isCancelled)
                } else {
                    ensureNotes()
                }
            } finally {
                gate.unlock()
            }
        }

        /**
         * The verses prologue — notes-gated delivered-index adoption when the
         * pack is installed, a plain file probe otherwise. Returns the staged
         * path (possibly null) and whether notes settled under the gate.
         */
        private fun probeStagedIndex(): Pair<String?, Boolean> {
            if (!sources.notesAvailable()) {
                // No notes gate: pack initialization can block on delivery,
                // and a plain file probe keeps verse search usable meanwhile.
                return sources.peekDeliveredIndexPath() to false
            }
            notesGate.lock()
            try {
                var stagedIndex: String? = null
                val notesConnection = sources.openNotesConnection()
                if (notesConnection != null) {
                    try {
                        stagedIndex = deliveryAdoption.tryAdoptDeliveredIndex(notesConnection)
                    } finally {
                        notesConnection.close()
                    }
                }
                if (stagedIndex == null) {
                    stagedIndex = sources.peekDeliveredIndexPath()
                }
                return stagedIndex to true
            } finally {
                notesGate.unlock()
            }
        }

        private fun ensureVerses(stagedIndex: String?, notesSettled: Boolean, isCancelled: () -> Boolean) {
            val source = sources.openVersesConnection() ?: return
            try {
                val fingerprint = fingerprintOf(source, SearchIndexSchema.VERSES_CONTENT_KEY)
                if (stagedIndex != null) {
                    tryAdoptDeliveredVerses(stagedIndex, fingerprint)
                    // The staged file is spent once both halves are settled —
                    // never leave hundreds of MB behind. While notes are still
                    // undetermined its notes half may yet be adopted.
                    if (notesSettled) {
                        SearchIndexAdoption.deleteStagedIndexFile(stagedIndex, indexPath)
                    } else {
                        sources.parkStagedIndex(stagedIndex)
                    }
                }
                VersesIndexBuilder.buildIfStale(
                    sharedConnection(), source, fingerprint, sources::seferOf, isCancelled,
                )
                stateLock.withLock {
                    ready[SearchIndexSchema.TABLE_VERSES] = fingerprint
                }
            } finally {
                source.close()
            }
        }

        private fun ensureNotes() {
            val connection = sources.openNotesConnection()
            commentaryAvailable = false
            val leftover: String?
            if (connection != null) {
                try {
                    leftover = deliveryAdoption.tryAdoptDeliveredIndex(connection)
                    val expected = fingerprintOf(connection, SearchIndexSchema.NOTES_CONTENT_KEY)
                    val stored = SearchIndexSchema.storedFingerprint(sharedConnection(), SearchIndexSchema.TABLE_NOTES)
                    commentaryAvailable = stored == expected
                    sources.markSearchIndexStale(!commentaryAvailable)
                    if (commentaryAvailable) {
                        stateLock.withLock {
                            ready[SearchIndexSchema.TABLE_NOTES] = expected
                            if (notesDocumentsCarryText == null) {
                                notesDocumentsCarryText = SearchIndexSchema.notesDocumentsCarryText(sharedConnection())
                            }
                        }
                    } else {
                        clearTable(SearchIndexSchema.TABLE_NOTES)
                    }
                } finally {
                    connection.close()
                }
            } else {
                // The notes pack was rejected or never arrived — drop the stale
                // table so the obsolete index does not linger. The staged index
                // file can outlive its pack; its verses half may still adopt.
                clearTable(SearchIndexSchema.TABLE_NOTES)
                leftover = sources.peekDeliveredIndexPath()
            }
            if (leftover != null) {
                // A staged file the notes generation cannot adopt can still carry
                // the matching verses table — adopt it before the file is removed.
                // The notes gate is already held; taking the verses gate keeps the
                // documented notes -> verses order.
                versesGate.lock()
                try {
                    val versesSource = sources.openVersesConnection()
                    if (versesSource != null) {
                        try {
                            val fingerprint = fingerprintOf(versesSource, SearchIndexSchema.VERSES_CONTENT_KEY)
                            tryAdoptDeliveredVerses(leftover, fingerprint)
                        } finally {
                            versesSource.close()
                        }
                    }
                } finally {
                    versesGate.unlock()
                }
                SearchIndexAdoption.deleteStagedIndexFile(leftover, indexPath)
            }
        }

        private fun clearTable(table: String) {
            stateLock.withLock {
                ready.remove(table)
                if (table == SearchIndexSchema.TABLE_NOTES) {
                    notesDocumentsCarryText = null
                }
            }
            SearchIndexSchema.clearTable(sharedConnection(), table)
        }

        /** The delivered notes-index adoption pipeline — sniff, reject, materialize, swap. */
        private val deliveryAdoption = DeliveryAdoption()

        /**
         * The delivered notes-index adoption pipeline — peek-before-restore
         * materialization, rejection memory and the gated swap.
         */
        private inner class DeliveryAdoption {
            /**
             * Adopts the prebuilt index staged with the notes pack when its stored
             * fingerprint matches the installed notes generation — replacing the
             * working index by atomic rename instead of re-importing the notes.
             * Returns the staged path when the file was left behind so the caller can
             * still mine its verses table before removal; null when nothing is staged
             * or the file moved.
             */
            fun tryAdoptDeliveredIndex(notesConnection: SearchIndexConnection): String? {
                val expected = fingerprintOf(notesConnection, SearchIndexSchema.NOTES_CONTENT_KEY)
                val index = sharedConnection()
                val stored = SearchIndexSchema.storedFingerprint(index, SearchIndexSchema.TABLE_NOTES)
                return if (stored == expected && !SearchIndexSchema.notesDocumentsCarryText(index)) {
                    stateLock.withLock {
                        ready[SearchIndexSchema.TABLE_NOTES] = expected
                        notesDocumentsCarryText = false
                    }
                    // Working index already matches — the staged copy can only still
                    // serve the independently fingerprinted verses table.
                    sources.peekDeliveredIndexPath()
                } else {
                    adoptStagedDelivery(expected, stored)
                }
            }

            /**
             * The adoption decision over a materialized delivery: sniff, reject the
             * duplicated fat layout, or swap under both gates. Returns the staged
             * path when it survives for verses mining; null when it moved or served nothing.
             */
            fun adoptStagedDelivery(expected: String, stored: String?): String? {
                val deliveredPath = materializeDelivery(expected, stored)
                if (deliveredPath == null || deliveredPath == indexPath) {
                    return null
                }
                val sniff = SearchIndexAdoption.sniffDelivered(connectionFactory, deliveredPath)
                return when {
                    sniff?.fingerprint != expected -> {
                        // Index generated for another notes generation — never adoptable
                        // as a whole, but its verses table can still match this device.
                        deliveredPath
                    }
                    stored == expected && sniff.carriesText -> {
                        // The working index is already current and the staged file is the
                        // same fat layout — a swap would not free the duplicated text.
                        // The recorded size is the delivery payload identity the probe
                        // compares against — the packaged-asset size the sources edge
                        // reports, so a gzip-wrapped delivery stays internally consistent
                        // (the reference PAD world delivers raw files where both sizes agree).
                        SearchIndexAdoption.rememberRejectedDelivery(indexPath, expected, payloadSize(deliveredPath))
                        stateLock.withLock {
                            ready[SearchIndexSchema.TABLE_NOTES] = expected
                            notesDocumentsCarryText = true
                        }
                        deliveredPath
                    }
                    else -> {
                        swapInDelivery(deliveredPath, sniff, expected)
                        null
                    }
                }
            }

            /**
             * Peek-before-restore materialization: when the staged copy is gone and
             * the pack would deliver the exact payload already rejected as the same
             * fat layout, restoring it would re-copy the whole payload on every
             * index cycle for no possible gain — the rejection probe short-circuits it.
             */
            fun materializeDelivery(expected: String, stored: String?): String? {
                var deliveredPath = sources.peekDeliveredIndexPath()
                if (deliveredPath == null) {
                    if (stored == expected &&
                        SearchIndexAdoption.isRejectedDelivery(indexPath, expected, sources.peekDeliveredIndexSize())
                    ) {
                        stateLock.withLock {
                            ready[SearchIndexSchema.TABLE_NOTES] = expected
                            notesDocumentsCarryText = true
                        }
                        return null
                    }
                    deliveredPath = sources.restoreDeliveredIndexPath()
                }
                return deliveredPath
            }

            /** The swap itself — under both gates, since a concurrent verses build or query may hold the index. */
            fun swapInDelivery(
                deliveredPath: String,
                sniff: DeliveredSniff,
                expected: String,
            ) {
                versesGate.lock()
                try {
                    val closeWorking = {
                        connectionLock.withLock {
                            sharedIndex?.close()
                            sharedIndex = null
                        }
                    }
                    val reopened = SearchIndexAdoption.swapWorkingIndex(
                        deliveredPath,
                        indexPath,
                        closeWorking = closeWorking,
                        reopenWorking = { openIndex() },
                    ) ?: return
                    rebindConnection(reopened)
                    stateLock.withLock {
                        ready.clear()
                        notesDocumentsCarryText = sniff.carriesText
                    }
                    if (sniff.carriesText) {
                        // The pack still holds this exact fat payload — never stage it again.
                        SearchIndexAdoption.rememberRejectedDelivery(indexPath, expected, payloadSize(indexPath))
                    } else {
                        SearchIndexAdoption.forgetRejectedDelivery(indexPath)
                    }
                } finally {
                    versesGate.unlock()
                }
            }

            /**
             * The payload byte identity recorded in the rejection marker: the packaged
             * size the sources edge reports when it can size the delivery without
             * staging it, else the on-disk file length. Using one identity on both the
             * recording and the probe side keeps the gzip-wrapped asset delivery
             * internally consistent.
             */
            fun payloadSize(fallbackPath: String): Long =
                sources.peekDeliveredIndexSize() ?: File(fallbackPath).length()

        }

        /** Adopts only the verses half of a staged file when its fingerprint matches the installed generation. */
        private fun tryAdoptDeliveredVerses(stagedPath: String, fingerprint: String) {
            if (stateLock.withLock { ready[SearchIndexSchema.TABLE_VERSES] } == fingerprint) {
                return
            }
            val stored = SearchIndexSchema.storedFingerprint(sharedConnection(), SearchIndexSchema.TABLE_VERSES)
            if (stored == fingerprint) {
                stateLock.withLock { ready[SearchIndexSchema.TABLE_VERSES] = fingerprint }
                return
            }
            val adopted = SearchIndexAdoption.adoptVersesFromStaged(
                sharedConnection(),
                stagedPath,
                indexPath,
                fingerprint,
            )
            if (adopted) {
                stateLock.withLock { ready[SearchIndexSchema.TABLE_VERSES] = fingerprint }
            }
        }

    }


    /** Closes the working connection — the engine reopens lazily on next use. */
    fun close() {
        connectionLock.withLock {
            sharedIndex?.close()
            sharedIndex = null
        }
    }

    /** Drops every cached readiness echo so a recovery retry rebuilds or re-adopts from scratch. */
    private fun resetReadiness() {
        stateLock.withLock {
            ready.clear()
            notesDocumentsCarryText = null
            commentaryAvailable = false
        }
    }

}

/**
 * Corrupt-cache recovery of the disposable index — the exact reference
 * contract: any storage failure of the derived cache deletes the index file
 * with its journaling sidecars and retries once against a clean rebuild,
 * because a derivation can never be worth a permanent search outage. The
 * retry's own failure propagates so the surface publishes the honest
 * unavailable status.
 */
internal class SearchIndexCacheRecovery(
    /** Filesystem path of the working index inside the cache directory. */
    private val indexPath: String,
    /** Closes the live working connection so the delete never meets a held handle. */
    private val closeWorking: () -> Unit,
    /** Drops cached readiness echoes so the retry settles every table again. */
    private val resetReadiness: () -> Unit,
) {
    /** Runs [operation], retrying once against a deleted cache after a storage failure. */
    fun <T> run(operation: () -> T): T = try {
        operation()
    } catch (ex: SearchIndexStorageException) {
        if (!deleteCorruptIndexFiles(ex)) throw ex
        operation()
    }

    /**
     * Closes the shared connection and deletes the index file with its
     * journaling sidecars. Returns false — propagating the original failure —
     * when there was nothing to delete; a file that resists deletion fails
     * loudly because retrying against it would hit the same corruption.
     */
    private fun deleteCorruptIndexFiles(failure: SearchIndexStorageException): Boolean {
        closeWorking()
        resetReadiness()
        val files = listOf(File(indexPath)) + INDEX_SIDECAR_SUFFIXES.map { File(indexPath + it) }
        val existing = files.filter(File::isFile)
        val undeleted = existing.filter { !it.delete() }
        if (undeleted.isNotEmpty()) {
            throw IOException("Could not delete corrupt search index", failure)
        }
        return existing.isNotEmpty()
    }
}

/**
 * Stable identity of the indexed content — the generation marker stored in
 * the content DB's `_metadata` folded into `v4:{id}:n{norm}`. Falls back
 * to file stats only for sources without metadata.
 */
/** .NET ticks per millisecond — the file-stats fallback mirrors the reference shape loosely. */
private const val TICKS_PER_MILLISECOND = 10_000L

/** Journaling sidecars of the working index file — corruption recovery deletes them together. */
private val INDEX_SIDECAR_SUFFIXES = listOf("-journal", "-shm", "-wal")

private fun fingerprintOf(source: SearchIndexConnection, contentKey: String): String {
    var id: String? = null
    try {
        id = source.scalarText("SELECT value FROM _metadata WHERE key = ?", listOf(contentKey))
    } catch (_: SearchIndexStorageException) {
        // The content DB may not carry _metadata.
    }
    if (id.isNullOrEmpty()) {
        val file = File(source.path)
        id = "${file.length()}:${file.lastModified() * TICKS_PER_MILLISECOND}"
    }
    return "v4:$id:n${SearchText.NORMALIZATION_VERSION}"
}

/** The selection, budget and ordering inputs one content-index search threads through every tier. */
class SearchIndexSelection(
    /** Enabled sefer ids. */
    val books: Set<Int>,
    /** Hit budget — the pipeline clamps it to the reference bounds. */
    val limit: Int,
    /** Relevance or generation ordering with commentator priorities. */
    val ordering: SearchOrdering = SearchOrdering(SearchSort.RELEVANCE, emptyMap()),
    /** The in-reader narrowing scope, or null for a global search. */
    val contentScope: SearchContentScope? = null,
    /** A tier entered only because this limit was expanded must not displace initial hits. */
    val firstPageLimit: Int = limit,
)

/** One scored hit of the index pipeline — the unit the search surface renders. */
class SearchIndexHit(
    /** Whether this hit is commentary (vs pasuk content). */
    val isCommentary: Boolean,
    row: SearchIndexHitRow,
    /** Normalized token-coverage score — the relevance ordering key. */
    val score: Int,
    /** Whether the match comes from a tier the initial page would not have queried. */
    val isAdditionalTier: Boolean = false,
) {
    /** Canonical perek id. */
    val perekId: Int = row.perekId

    /** Pasuk number within the perek. */
    val pasukNumber: Int = row.pasukNumber

    /** Perush id — zero for verses. */
    val perushId: Int = row.perushId

    /** Note index within the pasuk — slim commentary identity, zero for verses/fat rows. */
    val noteIdx: Int = row.noteIdx

    /** Plain hit body text — copied out of the row once slim bodies resolved. */
    val body: String = row.body
}

/**
 * The content-database operations the index engine needs — implemented by the
 * app wiring over the notes service and bundled content database, and by
 * fakes in host tests.
 */
interface SearchIndexContentSources {
    /** Opens the bundled verses content database read-only, or null when unavailable. */
    fun openVersesConnection(): SearchIndexConnection?

    /** Sefer id of [perekId] for index rows, or null when the perek is unknown. */
    fun seferOf(perekId: Int): Int?

    /** Opens the notes pack database read-only, or null when absent/rejected. */
    fun openNotesConnection(): SearchIndexConnection?

    /** Whether the notes pack is available right now. */
    fun notesAvailable(): Boolean

    /** The currently staged delivered-index file path, or null. */
    fun peekDeliveredIndexPath(): String?

    /** Restores (re-stages) the delivered-index payload and returns its path, or null. */
    fun restoreDeliveredIndexPath(): String?

    /** Byte size of the deliverable payload for the rejection marker, or null when undeliverable. */
    fun peekDeliveredIndexSize(): Long?

    /** Records whether the notes search index lags the pack generation — the settings surface reads this. */
    fun markSearchIndexStale(stale: Boolean)

    /** Parks a staged file whose notes half is undetermined for later settlement. */
    fun parkStagedIndex(stagedPath: String)

    /** Loads compressed note blobs per perek for slim hit-body resolution. */
    fun loadNoteBlobs(perekIds: Set<Int>): Map<Int, ByteArray>
}
