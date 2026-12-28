package com.tanah.daily929.dev.search

import java.util.concurrent.Executor
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * The versioned search controller — owns query versioning, cancellation and
 * the worker-lane dispatch of [SearchPipelineCore], plus the filter and
 * history state the search surface manipulates. Threading mirrors the
 * reference's debounce contract exactly: every keystroke cancels the previous
 * version synchronously, the debounced execution starts a new version on the
 * worker, and a superseded version never publishes — the no-stale-results
 * acceptance contract.
 *
 * State publication is listener-based so the type stays host-testable; the
 * Android binding mirrors every callback into Compose state.
 */
class SearchController(
    /** The worker lane searches execute on — serialized, never the UI thread. */
    private val worker: Executor,
    /** Factory of the pipeline service dependencies — invoked per search so catalog/probe snapshots stay fresh. */
    private val servicesFactory: () -> SearchServices,
    /** The durable recent-searches store. */
    val history: GlobalSearchHistory,
) {
    /** Filter state — selected kinds and sefarim with the availability probes applied. */
    val filters = SearchFilterState()

    /** Result ordering preference — relevance or generation. */
    @Volatile
    var sorting: SearchSort = SearchSort.RELEVANCE

    /** Hit budget per search — clamped inside the pipeline. */
    @Volatile
    var resultsLimit: Int = DEFAULT_RESULTS_LIMIT

    /** Reader-owned corpus narrowing, null for the global corpus. */
    @Volatile
    var contentScope: SearchContentScope? = null

    private val searchVersion = AtomicInteger(0)
    private val cancelled = AtomicBoolean(false)

    /** Latest publication — null before the first search. Read on any thread, written on the worker. */
    val latestPublication: SearchPublication?
        get() = versionedPublication?.takeIf { it.first == searchVersion.get() }?.second

    @Volatile
    private var versionedPublication: Pair<Int, SearchPublication>? = null

    /** Whether a search version is actively executing. */
    @Volatile
    var isLoading: Boolean = false
        private set

    /** The last failure copy, empty when the active search is healthy. */
    @Volatile
    var errorMessage: String = ""
        private set

    /** Publication listener — the binding mirrors it into Compose state. Null-safe swaps only. */
    @Volatile
    var publicationListener: ((SearchPublication) -> Unit)? = null

    /** Loading-state listener for the binding. */
    @Volatile
    var loadingListener: ((Boolean) -> Unit)? = null

    /** Error listener for the binding. */
    @Volatile
    var errorListener: ((String) -> Unit)? = null

    /**
     * The availability state machine — the probes the pipeline uses, replaced
     * in tests and bound to the platform edges in production. Defensive by
     * contract: probe failure assumes available.
     */
    @Volatile
    var networkProbe: () -> Boolean = { true }

    /** Installed-pack probe — same defensive contract as [networkProbe]. */
    @Volatile
    var commentaryPackProbe: () -> Boolean = { true }

    /** Kinds the latest search skipped because their prerequisite was missing. */
    @Volatile
    private var skippedUnavailableKinds: Set<SearchKind> = emptySet()

    /** True when a kind the last search skipped can serve a search now — the re-run trigger. */
    fun hasRegainedAvailableKind(): Boolean {
        val skipped = skippedUnavailableKinds
        if (skipped.isEmpty()) {
            return false
        }
        val online = safeProbe(networkProbe)
        val pack = safeProbe(commentaryPackProbe)
        return skipped.any { SearchKindAvailability.isAvailable(it, online, pack) }
    }

    /** Kinds the last search skipped — the filter sheet's re-run surface. */
    fun skippedKinds(): Set<SearchKind> = skippedUnavailableKinds

    /**
     * Starts a new search version for [phrase]. Cancels any in-flight version
     * synchronously — exactly the reference's CancelSearch-then-run ordering.
     * An empty/whitespace phrase clears results without searching.
     */
    fun search(
        phrase: String,
        isCancelled: AtomicBoolean = AtomicBoolean(false),
        includeResultWindow: Boolean = false,
    ) {
        cancelInFlight()
        val version = searchVersion.incrementAndGet()
        val normalized = SearchText.normalize(phrase)
        if (normalized.isEmpty()) {
            lane.publish(SearchPublication(emptyList(), "", showPerushimDownloadLink = false), version)
            lane.setLoading(false, version)
            return
        }
        lane.setLoading(true, version)
        lane.setError("", version)
        val cancellation = AtomicBoolean(false)
        // Cancellation identity exists before the queued worker body starts.
        // Otherwise cancel-then-type could flip nothing and a stale queued
        // version would still open remote requests before its version probe ran.
        inFlightCancellation = cancellation
        val firstPageLimit = resultsLimit
        val windowLimit = if (includeResultWindow) SearchPipelineCore.MAX_RESULTS_LIMIT else firstPageLimit
        val limits = SearchResultLimits(firstPageLimit, windowLimit)
        worker.execute {
            runVersion(version, phrase, isCancelled, cancellation, limits)
        }
    }

    /**
     * Records [phrase] in history — the submit path only, never live typing.
     * Normalized-form dedup and the 20-entry cap live inside [history].
     */
    fun recordHistory(phrase: String) {
        history.record(phrase)
    }

    /** Cancels the in-flight version — the reference's CancelSearch: version bump plus cancellation probe flip. */
    fun cancelSearch() {
        cancelInFlight()
        searchVersion.incrementAndGet()
        lane.setLoading(force = false)
    }

    @Volatile
    private var inFlightCancellation: AtomicBoolean? = null

    /** Cancels the in-flight version synchronously — the binding's close/clear path. */
    fun cancelInFlight() {
        inFlightCancellation?.set(true)
        inFlightCancellation = null
    }

    /**
     * The worker-body failure boundary mirrors the reference exactly: a search
     * failure surfaces the error copy and never escapes the lane; cancellation
     * is the one control-flow exception rethrown through the boundary.
     */
    @Suppress("TooGenericExceptionCaught")
    private fun runVersion(
        version: Int,
        phrase: String,
        externalCancellation: AtomicBoolean,
        cancellation: AtomicBoolean,
        limits: SearchResultLimits,
    ) {
        val services = servicesFactory()
        val input = SearchInput(
            rawPhrase = phrase,
            enabledKinds = filters.enabledKinds(),
            enabledSefarim = filters.enabledSefarim(),
            sort = sorting,
            limits = limits,
            contentScope = contentScope,
        )
        val online = safeProbe(networkProbe)
        val pack = safeProbe(commentaryPackProbe)
        skippedUnavailableKinds = input.enabledKinds.filter {
            !SearchKindAvailability.isAvailable(it, online, pack)
        }.toSet()
        val probedServices = ProbedSearchServices(services, networkProbe, commentaryPackProbe)
        try {
            SearchPipelineCore.run(
                input = input,
                services = probedServices,
                isCurrent = { searchVersion.get() == version },
                isCancelled = { cancellation.get() || externalCancellation.get() || searchVersion.get() != version },
                publish = { publication -> lane.publish(publication, version) },
            )
        } catch (ex: Exception) {
            if (searchVersion.get() == version && ex !is SearchPipelineCancellation) {
                System.err.println("Search version $version failed: ${ex.message}")
                lane.setError(SearchPipelineCore.ERROR_MESSAGE, version)
            }
        } finally {
            lane.setLoading(false, version)
        }
    }

    /** The version-gated publication lane — every listener notification flows through one current-version guard. */
    private val lane = VersionedLane()

    /**
     * The version-gated publication lane — a superseded version never surfaces
     * results, loading flips, or errors, exactly like the reference's
     * cancellation-token generation checks.
     */
    private inner class VersionedLane {
        /** Surfaces [publication] when [version] is still current. */
        fun publish(publication: SearchPublication, version: Int) {
            if (searchVersion.get() != version) {
                return
            }
            versionedPublication = version to publication
            publicationListener?.invoke(publication)
        }

        /** Flips the loading surface when [version] is still current. */
        fun setLoading(loading: Boolean, version: Int) {
            if (searchVersion.get() != version) {
                return
            }
            setLoading(force = loading)
        }

        /** Flips the loading surface unconditionally — the cancel/clear path. */
        fun setLoading(force: Boolean) {
            isLoading = force
            loadingListener?.invoke(force)
        }

        /** Surfaces [message] when [version] is still current. */
        fun setError(message: String, version: Int) {
            if (searchVersion.get() != version) {
                return
            }
            errorMessage = message
            errorListener?.invoke(message)
        }
    }

    /** Controller constants. */
    companion object {
        /** The default hit budget of the reference surface. */
        const val DEFAULT_RESULTS_LIMIT = 10
    }
}

/** Runs an availability probe defensively — failure assumes available, exactly the reference contract. */
@Suppress("TooGenericExceptionCaught")
private fun safeProbe(probe: () -> Boolean): Boolean = try {
    probe()
} catch (_: Throwable) {
    true
}

/** Wraps the factory services with the controller's defensive probes. */
private class ProbedSearchServices(
    private val delegate: SearchServices,
    private val networkProbe: () -> Boolean,
    private val commentaryPackProbe: () -> Boolean,
) : SearchServices by delegate {
    override fun networkProbe(): Boolean = safeProbe(networkProbe)

    override fun commentaryPackProbe(): Boolean = safeProbe(commentaryPackProbe)
}
