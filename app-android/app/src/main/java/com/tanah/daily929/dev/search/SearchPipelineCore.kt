package com.tanah.daily929.dev.search

import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.search.index.SearchIndexEngine
import com.tanah.daily929.dev.search.index.SearchIndexSelection

/**
 * The versioned progressive search pipeline — the exact orchestration port of
 * the reference `SearchViewModel.SearchAsync` with the UI concerns removed:
 * screens and authors first, then perek, then per-table content hits, then
 * each remote merge as it completes. Every stage publishes through
 * [publish] only while [isCurrent] still belongs to this search's version,
 * so a superseded query never mutates the visible list — the no-stale-results
 * acceptance contract.
 *
 * Remote kinds start beside the local pipeline: their request handles are
 * already in flight while the local indexes load, and a slow or unreachable
 * API can never hold back local results.
 */
object SearchPipelineCore {
    /** The error copy of a failed search — exact reference string. */
    const val ERROR_MESSAGE = "שגיאה בחיפוש. נסו שוב"

    /** Article remote scores scale into the local 0–110 range exactly like the reference. */
    private const val ARTICLE_SCORE_SCALE = 100.0

    /**
     * Runs one search version end-to-end. Blocking — the caller owns the
     * worker lane. [isCurrent] probes version ownership; [isCancelled] probes
     * cooperative cancellation. Both must be cheap and thread-safe.
     */
    fun run(
        input: SearchInput,
        services: SearchServices,
        isCurrent: () -> Boolean,
        isCancelled: () -> Boolean,
        publish: (SearchPublication) -> Unit,
    ) {
        PipelineRun(input, services, isCurrent, isCancelled, publish).execute()
    }

    /**
     * One search version's mutable run state — the accumulation, availability
     * copy and in-flight remote merges, with every progressive stage as a
     * small method so the orchestration ordering stays readable at a glance.
     */
    private class PipelineRun(
        private val input: SearchInput,
        private val services: SearchServices,
        private val isCurrent: () -> Boolean,
        private val isCancelled: () -> Boolean,
        private val publish: (SearchPublication) -> Unit,
    ) {
        /** Normalized content phrase — author titles alone tolerate dropping the optional honorific. */
        private val phrase = SearchText.normalize(input.rawPhrase)

        /** The reference's OptimizedSearchPhrase — only author identity strips the optional honorific. */
        private val authorPhrase = phrase.removePrefix("הרב ")
        private val hitLimit = input.limits.window.coerceIn(1, MAX_RESULTS_LIMIT)
        private val results = mutableListOf<SearchResult>()
        private val additionalTierResults = mutableSetOf<SearchResult>()
        private val availability = mutableListOf<String>()
        private var showPerushimDownloadLink = false
        private val completions = java.util.concurrent.LinkedBlockingQueue<SearchRemoteMerge>()
        private var pendingMerges = 0
        private val online = services.networkProbe()
        private val packAvailable = services.commentaryPackProbe()
        private val effectiveKinds = input.enabledKinds.filter { kind ->
            SearchKindAvailability.isAvailable(kind, online, packAvailable)
        }.toSet()

        /** The whole version end-to-end: availability copy, remote start, local stages, remote merges. */
        fun execute() {
            try {
                throwIfCancelled(isCancelled)
                collectAvailabilityCopy()
                startRemoteMerges()
                runLocalStages()
                consumeRemoteMerges()
                throwIfCancelled(isCancelled)
                publishStage()
            } catch (_: SearchPipelineCancellation) {
                // A superseded or cancelled query publishes nothing more.
            }
        }

        /** The skipped-kind availability copy — exact reference wording and download-link semantics. */
        private fun collectAvailabilityCopy() {
            val skipped = input.enabledKinds.filter { kind ->
                !SearchKindAvailability.isAvailable(kind, online, packAvailable)
            }
            for (kind in input.enabledKinds.sortedBy { it.ordinal }.filter { it in skipped }) {
                if (kind == SearchKind.PERUSH) {
                    availability += SearchKindAvailability.COMMENTARY_DOWNLOAD_HINT
                    showPerushimDownloadLink = true
                } else {
                    availability += SearchKindAvailability.offlineMessage(kind)
                }
            }
        }

        /**
         * Remote merges start beside the local pipeline — in flight while the
         * local indexes load, never blocking them. Every started merge posts
         * itself into the shared completion queue exactly once.
         */
        private fun startRemoteMerges() {
            if (SearchKind.ARTICLES in effectiveKinds) {
                services.startArticleSearch(phrase, hitLimit, completions, isCancelled)
                pendingMerges += 1
            }
            if (SearchKind.TANAHPEDIA in effectiveKinds) {
                services.startTanahpediaSearch(phrase, hitLimit, completions, isCancelled)
                pendingMerges += 1
            }
        }

        /** The local progressive stages — authors, screens, perakim, then per-table content hits. */
        private fun runLocalStages() {
            val localIndex = GlobalSearchIndex(services.catalog)
            if (SearchKind.AUTHOR in effectiveKinds) {
                results += authorResults(hitLimit, authorPhrase, services)
            }
            if (SearchKind.SCREEN in effectiveKinds) {
                results += localIndex.findScreens(phrase).map { hit ->
                    ScreenSearchResult(hit.route, hit.title, hit.subtitle, phrase)
                }
                publishStage()
            }
            if (SearchKind.PEREK in effectiveKinds) {
                throwIfCancelled(isCancelled)
                results += perekResults(input, phrase, localIndex, isCancelled)
            }
            throwIfCancelled(isCancelled)
            publishStage()
            runContentStages()
            flagUnavailableCommentary()
        }

        /** Pasuk then perush — each table's hits publish as one progressive stage. */
        private fun runContentStages() {
            for ((kind, tableActive) in listOf(
                SearchKind.PASUK to true,
                SearchKind.PERUSH to false,
            )) {
                val indexEngine = services.indexEngine
                if (kind !in effectiveKinds || indexEngine == null) {
                    continue
                }
                val ordering = SearchOrdering(input.sort, services.commentaryPriorities())
                val hits = indexEngine.search(
                    query = phrase,
                    searchPasuk = tableActive,
                    searchPerush = !tableActive,
                    selection = SearchIndexSelection(
                        books = input.enabledSefarim,
                        limit = hitLimit,
                        ordering = ordering,
                        contentScope = input.contentScope,
                        firstPageLimit = if (input.sort == SearchSort.GENERATION) input.limits.firstPage else hitLimit,
                    ),
                    isCancelled = isCancelled,
                )
                for (hit in hits) {
                    val target = if (hit.isAdditionalTier) additionalTierResults else results
                    target += contentResult(hit, input, phrase, ordering, services)
                }
                throwIfCancelled(isCancelled)
                publishStage()
            }
        }

        /** The no-commentary-index case still invites the pack download — the availability contract. */
        private fun flagUnavailableCommentary() {
            if (SearchKind.PERUSH in effectiveKinds && services.indexEngine?.commentaryAvailable == false) {
                if (SearchKindAvailability.COMMENTARY_DOWNLOAD_HINT !in availability) {
                    availability += SearchKindAvailability.COMMENTARY_DOWNLOAD_HINT
                }
                showPerushimDownloadLink = true
            }
        }

        /**
         * Consumes each remote merge as it completes — a stalled request must
         * not hold back an already-finished sibling response.
         */
        private fun consumeRemoteMerges() {
            while (pendingMerges > 0) {
                throwIfCancelled(isCancelled)
                val completed = completions.poll(
                    COMPLETION_POLL_MILLIS,
                    java.util.concurrent.TimeUnit.MILLISECONDS,
                ) ?: continue
                pendingMerges -= 1
                when (val outcome = completed.outcome()) {
                    is RemoteSearchOutcome.Hits -> results += outcome.results
                    is RemoteSearchOutcome.Unavailable -> availability += outcome.message
                    null -> Unit
                }
                // Every merge publishes as it lands — a stalled sibling never
                // holds back an already-finished response.
                publishStage()
            }
        }

        /** Publishes the current accumulation — only while this version still owns the surface. */
        private fun publishStage() {
            if (!isCurrent()) {
                return
            }
            publish(
                SearchPublication(
                    results = pagedSlice(),
                    availabilityMessage = availability.joinToString("\n"),
                    showPerushimDownloadLink = showPerushimDownloadLink,
                ),
            )
        }

        private fun pagedSlice(): List<SearchResult> {
            val firstPageLimit = input.limits.firstPage.coerceIn(1, hitLimit)
            if (additionalTierResults.isEmpty() || firstPageLimit == hitLimit) {
                return visibleSlice(results, input.sort, hitLimit)
            }

            val firstPage = visibleSlice(results, input.sort, firstPageLimit)
            val remaining = (results + additionalTierResults) - firstPage.toSet()
            return firstPage + visibleSlice(
                remaining, input.sort, hitLimit - firstPage.size, additionalTierResults,
            )
        }
    }

    /** Throws the pipeline cancellation when the probe says this version is dead. */
    private fun throwIfCancelled(isCancelled: () -> Boolean) {
        if (isCancelled()) {
            throw SearchPipelineCancellation
        }
    }

    /** The ordering + cap of one publication — exact reference `PublishResults` semantics. */
    fun visibleSlice(
        results: List<SearchResult>,
        sort: SearchSort,
        limit: Int,
        additionalTierResults: Set<SearchResult> = emptySet(),
    ): List<SearchResult> =
        (if (sort == SearchSort.GENERATION) {
            results.sortedWith(
                compareBy<SearchResult> { it is PerushSearchResult && it in additionalTierResults }
                    .thenBy { it.generationOrder }
                    .thenBy { it in additionalTierResults }
                    .thenBy { it.sourceOrder }
                    .thenByDescending { it.score },
            )
        } else {
            results.sortedWith(
                compareByDescending<SearchResult> { it.score }
                    .thenBy { if (it is PerushSearchResult) it.generationOrder else Int.MIN_VALUE },
            )
        }).take(limit.coerceIn(1, MAX_RESULTS_LIMIT))

    /** Upper results cap of the reference clamp. */
    const val MAX_RESULTS_LIMIT = 50

    private fun authorResults(hitLimit: Int, phrase: String, services: SearchServices): List<SearchResult> =
        services.authors()
            .map { author -> author to SearchText.scoreNormalized(author.name, phrase) }
            .filter { (_, score) -> score > 0 }
            .map { (author, score) ->
                AuthorSearchResult(
                    authorId = author.id,
                    authorName = author.name,
                    details = author.details,
                    searchPhrase = phrase,
                ).apply {
                    this.score = score
                    this.thumbnailUrl = author.thumbnailUrl
                }
            }
            .sortedByDescending { it.score }
            .take(hitLimit)

    /**
     * Converts the shared index's scored perek hits into pipeline results.
     * Filtering happens after matching because the index already ordered the
     * full catalog with the reference spelling variants; disabled sefarim are
     * a provider constraint, never a separate matching dialect.
     */
    internal fun perekResults(
        input: SearchInput,
        phrase: String,
        localIndex: GlobalSearchIndex,
        isCancelled: () -> Boolean,
    ): List<SearchResult> = localIndex.findPerakim(phrase)
        .filter { hit ->
            throwIfCancelled(isCancelled)
            hit.seferId in input.enabledSefarim
        }
        .map { hit ->
            PerekSearchResult(
                perekId = hit.perekId ?: 0,
                seferId = hit.seferId ?: 0,
                source = hit.title,
                header = hit.subtitle,
                searchPhrase = phrase,
            ).apply {
                score = hit.score
            }
        }

    private fun contentResult(
        hit: com.tanah.daily929.dev.search.index.SearchIndexHit,
        input: SearchInput,
        phrase: String,
        ordering: SearchOrdering,
        services: SearchServices,
    ): SearchResult {
        val source = services.catalog?.perekSource(hit.perekId).orEmpty()
        val pasukLetters = Gematria.toLetters(hit.pasukNumber)
        return if (hit.isCommentary) {
            val perushName = (services.perushName(hit.perushId) ?: "פירוש")
            PerushSearchResult(
                perushId = hit.perushId,
                perekId = hit.perekId,
                pasukNumber = hit.pasukNumber,
                noteIdx = hit.noteIdx,
                noteText = hit.body,
                searchPhrase = phrase,
            ).apply {
                title = "$perushName - $source $pasukLetters"
                score = hit.score
                generationOrder = ordering.yearFor(hit.perushId)
            }
        } else {
            PasukSearchResult(
                perekId = hit.perekId,
                pasukNumber = hit.pasukNumber,
                verseText = hit.body,
                searchPhrase = phrase,
            ).apply {
                title = "$source $pasukLetters"
                score = hit.score
                generationOrder = ordering.yearFor(hit.perushId)
            }
        }
    }

    /** The completion-queue poll slice — short enough that cancellation stays responsive. */
    private const val COMPLETION_POLL_MILLIS = 50L
}

/** Cooperative-cancellation signal of the pipeline — deliberate control flow. */
object SearchPipelineCancellation : RuntimeException("search pipeline cancelled", null, false, false) {
    /** Reads the constant. */
    private fun readResolve(): Any = SearchPipelineCancellation
}
