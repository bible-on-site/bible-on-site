package com.tanah.daily929.dev.search

import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.search.index.SearchIndexEngine
import java.util.concurrent.BlockingQueue

/**
 * One search execution's immutable input — the versioned snapshot of phrase,
 * filters, ordering and caps the pipeline runs against.
 */
class SearchInput(
    /** The raw phrase as typed — normalization happens inside the pipeline. */
    val rawPhrase: String,
    /** Selected kinds — intent, including ones whose prerequisite is missing. */
    val enabledKinds: Set<SearchKind>,
    /** Selected sefarim ids. */
    val enabledSefarim: Set<Int>,
    /** Result ordering preference. */
    val sort: SearchSort,
    /** Page and window hit budgets — clamped 1-50 inside the pipeline. */
    val limits: SearchResultLimits,
    /** Reader content scope — null is the global corpus. */
    val contentScope: SearchContentScope? = null,
)

/** The initial page and full window result limits for one search version. */
class SearchResultLimits(val firstPage: Int, val window: Int = firstPage)

/** Content corpus narrowing owned by a reader surface. */
data class SearchContentScope(
    /** Canonical perek the reader searches within. */
    val perekId: Int,
    /** Focused pasuk narrowing, or null for the whole chapter. */
    val pasukNumber: Int? = null,
)

/** One progressive publication of the visible slice plus availability copy. */
class SearchPublication(
    /** The ordered visible results — an immutable snapshot. */
    val results: List<SearchResult>,
    /** Why selected kinds were skipped, one line per kind — empty when nothing was skipped. */
    val availabilityMessage: String,
    /** Whether the commentary-download affordance row renders. */
    val showPerushimDownloadLink: Boolean,
)

/** The outcome of one remote search request — merged hits or an availability note. */
sealed class RemoteSearchOutcome {
    /** Ranked remote hits ready to merge. */
    class Hits(
        /** The mapped results. */
        val results: List<SearchResult>,
    ) : RemoteSearchOutcome()

    /** The remote kind degraded — the exact availability copy. */
    class Unavailable(
        /** Exact Hebrew availability message. */
        val message: String,
    ) : RemoteSearchOutcome()
}

/**
 * One in-flight remote search merge. Implementations post themselves into
 * their completion queue exactly once — complete or not — so the pipeline can
 * block on the queue rather than poll. Outcome is null when the request was
 * cancelled or superseded silently.
 */
interface SearchRemoteMerge {
    /** The outcome once completed — null for silent cancellation. */
    fun outcome(): RemoteSearchOutcome?
}

/** One author row of the starter snapshot the author pipeline scores. */
class SearchAuthorRow(
    /** Canonical author id. */
    val id: Int,
    /** Display name — the primary scoring target. */
    val name: String,
    /** Bio/details text the snippet highlights. */
    val details: String,
    /** Thumbnail URL when present. */
    val thumbnailUrl: String?,
)

/**
 * The service dependencies the pipeline consumes — every piece is an
 * interface so host tests pin the orchestration against fakes while the
 * production wiring binds the real engine, catalog and GraphQL edges.
 */
interface SearchServices {
    /** The local FTS index engine, or null when content search is unconfigured. */
    val indexEngine: SearchIndexEngine?

    /** The validated perek catalog, or null until startup settles. */
    val catalog: PerekCatalog?

    /** Connectivity probe — defensive: probe failure assumes online. */
    fun networkProbe(): Boolean

    /** Installed commentary-pack probe — defensive: probe failure assumes present. */
    fun commentaryPackProbe(): Boolean

    /** Starter-snapshot author rows. */
    fun authors(): List<SearchAuthorRow>

    /** Catalog priority per perush id — the generation-ordering payload. */
    fun commentaryPriorities(): Map<Int, Int>

    /** Display name of one perush, or null when unknown. */
    fun perushName(perushId: Int): String?

    /**
     * Starts the remote article-content search — the request must already be
     * in flight when this returns, completing by posting the merge into
     * [completions]. Failures degrade to [RemoteSearchOutcome.Unavailable]
     * inside the merge, never throw here.
     */
    fun startArticleSearch(
        phrase: String,
        limit: Int,
        completions: BlockingQueue<SearchRemoteMerge>,
        isCancelled: () -> Boolean,
    ): SearchRemoteMerge

    /**
     * Starts the remote Tanahpedia entry search — same in-flight contract as
     * [startArticleSearch].
     */
    fun startTanahpediaSearch(
        phrase: String,
        limit: Int,
        completions: BlockingQueue<SearchRemoteMerge>,
        isCancelled: () -> Boolean,
    ): SearchRemoteMerge
}
