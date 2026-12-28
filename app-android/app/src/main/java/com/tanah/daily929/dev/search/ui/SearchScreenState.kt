package com.tanah.daily929.dev.search.ui

import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.search.AndroidSearchEnvironment
import com.tanah.daily929.dev.search.SearchController
import com.tanah.daily929.dev.search.SearchKind
import com.tanah.daily929.dev.search.SearchResult
import com.tanah.daily929.dev.search.SearchSort

/**
 * The Compose-state bridge over the versioned [com.tanah.daily929.dev.search.SearchController]
 * — mirrors every worker-lane publication into Compose state on the main
 * thread and implements the reference's exact interaction contract:
 *
 * - every keystroke updates the query, clears visible results, and schedules
 *   a 500 ms-debounced search;
 * - submit remembers the phrase in history, searches immediately and the
 *   caller hides the keyboard;
 * - an empty query shows the persisted recent-searches list instead of
 *   results;
 * - filter changes re-run the open search immediately;
 * - regained prerequisites (network, commentary pack) re-run an open search
 *   — the acceptance contract's availability state machine.
 */
internal class SearchScreenState(
    environment: AndroidSearchEnvironment,
    /** Result-tap navigation sink — the shell routes by result kind. */
    private val onNavigate: (SearchResult) -> Unit,
    /** The perushim-download navigation sink — the availability link row invokes it. */
    val onOpenPerushimDownload: () -> Unit,
    /** The controller instance — the global surface uses the environment's, the in-reader bar its own scoped one. */
    internal val controller: SearchController = environment.controller,
    private val allowLoadMore: Boolean = false,
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val environment = environment

    /** The live query text. */
    var query by mutableStateOf("")
        internal set

    internal var resultWindow by mutableStateOf(SearchResultWindow.start(controller.resultsLimit))

    var resultPool by mutableStateOf<List<SearchResult>>(emptyList())
        internal set

    /** Visible results — empty while typing or when nothing matched. */
    val results: List<SearchResult>
        get() = resultPool.take(resultWindow.size)

    val hasMoreResults: Boolean
        get() = allowLoadMore && resultWindow.hasMore(resultPool.size)

    /** True while a search version executes. */
    var isLoading by mutableStateOf(false)
        private set

    /** Failure copy, empty when healthy. */
    var errorMessage by mutableStateOf("")
        internal set

    /** Availability explanation copy, empty when every selected kind can serve. */
    var availabilityMessage by mutableStateOf("")
        internal set

    /** True when the availability copy invites the perushim-pack download. */
    var showPerushimDownloadLink by mutableStateOf(false)
        private set

    /** Persisted recent searches — re-read whenever the query empties. */
    var recentSearches by mutableStateOf<List<String>>(emptyList())
        internal set

    /** Enabled kinds mirror — the filter sheet reads and writes through the controller. */
    val filters = controller.filters

    /** Compose observation tick of imperative filter mutations. */
    var filterVersion by mutableIntStateOf(0)
        internal set

    /** Compose observation tick of connectivity/pack prerequisite transitions. */
    var prerequisiteVersion by mutableIntStateOf(0)
        private set

    /** Catalog-backed sefer-name lookup — the composition installs it for the books sheet. */
    var seferNameLookup: ((Int) -> String?)? = null

    /** Whether the results panel is open — the floating-bar contract. */
    var isPanelOpen by mutableStateOf(false)
        private set

    /** Input placeholder — the reader scope sets it to the current unit source. */
    var placeholder by mutableStateOf(SearchCopy.PLACEHOLDER)

    private val debouncer = SearchDebouncer(mainHandler)
    private var debounceWaiting = false
    private var observedStarterSnapshot = environment.starterSnapshot
    private val prerequisiteChangedListener: () -> Unit = {
        mainHandler.post { onPrerequisiteRegained() }
    }

    init {
        environment.addPrerequisiteChangedListener(prerequisiteChangedListener)
        controller.publicationListener = { publication ->
            mainHandler.post {
                if (controller.latestPublication === publication) {
                    resultPool = publication.results
                    availabilityMessage = publication.availabilityMessage
                    showPerushimDownloadLink = publication.showPerushimDownloadLink
                }
            }
        }
        controller.loadingListener = { loading ->
            mainHandler.post {
                // A false publication belonging to the just-cancelled worker must
                // not erase the visible searching state of the debounce window.
                if (!debounceWaiting || loading) {
                    isLoading = loading
                }
            }
        }
        controller.errorListener = { message ->
            mainHandler.post { errorMessage = message }
        }
        recentSearches = controller.history.read()
    }

    /** Opens the panel and focuses the input — a restored non-empty session searches again immediately. */
    fun open() {
        isPanelOpen = true
        environment.ensureAuthorsLoaded()
        if (query.isNotBlank()) {
            scheduleSearch(0, resetWindow = false)
        }
    }

    /** Closes the panel — superseded searches never publish again. */
    fun close() {
        isPanelOpen = false
        debounceWaiting = false
        debouncer.cancel()
        controller.cancelSearch()
    }

    /** Every keystroke: update, clear, debounce — exactly the reference ordering. */
    fun onQueryChange(text: String) {
        query = text
        availabilityMessage = ""
        if (text.isBlank()) {
            recentSearches = controller.history.read()
        }
        scheduleSearch(DEBOUNCE_MILLIS)
    }

    /** Submit — or load a tapped history phrase — remember it and search immediately. */
    fun submit(phrase: String? = null) {
        val changed = phrase != null && phrase != query
        if (phrase != null) {
            query = phrase
        }
        if (query.isNotBlank()) {
            controller.history.record(query)
        }
        scheduleSearch(0, resetWindow = changed)
    }

    /** Filter changes re-run immediately; [reset] first restores every filter and execution option. */
    fun onFiltersChanged(reset: Boolean = false) {
        if (reset) {
            filters.resetKindsToDefaults()
            filters.setAllSefarimEnabled(true)
            controller.resultsLimit = SearchController.DEFAULT_RESULTS_LIMIT
            controller.sorting = SearchSort.RELEVANCE
        }
        filterVersion++
        scheduleSearch(0)
    }

    /** A prerequisite/data transition refreshes sheet availability and re-runs whatever the transition can complete. */
    fun onPrerequisiteRegained() {
        // Connectivity regain is also the lazy authors retry signal; once the
        // snapshot arrives its observer notification re-runs the open query.
        environment.ensureAuthorsLoaded()
        prerequisiteVersion++
        val starterSnapshot = environment.starterSnapshot
        val authorsArrived = starterSnapshot !== observedStarterSnapshot &&
            starterSnapshot?.authors?.isNotEmpty() == true &&
            filters.isKindEnabled(SearchKind.AUTHOR)
        observedStarterSnapshot = starterSnapshot
        val activeQuery = isPanelOpen && query.isNotBlank()
        val rerunNeeded = controller.hasRegainedAvailableKind() || authorsArrived
        if (activeQuery && rerunNeeded) {
            scheduleSearch(0, resetWindow = false)
        }
    }

    /** Result tap — remember, cancel in-flight, navigate. */
    fun selectResult(result: SearchResult) {
        if (query.isNotBlank()) {
            controller.history.record(query)
        }
        debounceWaiting = false
        debouncer.cancel()
        controller.cancelSearch()
        onNavigate(result)
    }

    /** Result ordering preference. */
    var sorting: SearchSort
        get() = controller.sorting
        set(value) {
            controller.sorting = value
            filterVersion++
            scheduleSearch(0)
        }

    /** Result limit — clamped in the pipeline. */
    var resultsLimit: Int
        get() = controller.resultsLimit
        set(value) {
            controller.resultsLimit = value
            filterVersion++
            scheduleSearch(0)
        }

    /** Expands the currently published results without restarting the search. */
    fun loadMore() {
        if (hasMoreResults) resultWindow = resultWindow.grow(resultPool.size)
    }

    private fun scheduleSearch(delayMillis: Long, resetWindow: Boolean = true) {
        debouncer.cancel()
        // Cancellation is versioned at keystroke time, not only when the
        // debounce fires: an older worker must never republish into the
        // freshly cleared result list during the 500 ms window.
        controller.cancelSearch()
        if (resetWindow) {
            resultWindow = SearchResultWindow.start(controller.resultsLimit)
            resultPool = emptyList()
        }
        if (!isPanelOpen || query.isBlank()) {
            debounceWaiting = false
            isLoading = false
            return
        }
        debounceWaiting = true
        isLoading = true
        debouncer.schedule(delayMillis) {
            debounceWaiting = false
            controller.search(query, includeResultWindow = allowLoadMore)
        }
    }

    /** Detaches listeners — the composition disposes with the screen. */
    fun dispose() {
        debounceWaiting = false
        debouncer.cancel()
        controller.cancelSearch()
        environment.removePrerequisiteChangedListener(prerequisiteChangedListener)
        controller.publicationListener = null
        controller.loadingListener = null
        controller.errorListener = null
    }

    /** Live connectivity probe — the kinds sheet renders availability reasons from it. */
    val networkAvailable: Boolean
        get() = runCatching { controller.networkProbe() }.getOrDefault(true)

    /** Live commentary-pack probe — the kinds sheet renders the pack reason from it. */
    val commentaryPackAvailable: Boolean
        get() = runCatching { controller.commentaryPackProbe() }.getOrDefault(true)

    /** Interaction-timing constants. */
    companion object {
        /** The reference's exact debounce interval. */
        const val DEBOUNCE_MILLIS = 500L
    }
}

/**
 * The exact 500 ms keystroke debounce mechanics — one pending runnable on the
 * main handler, replaced on every keystroke and dropped on close. Extracted
 * because the timing contract is the reference surface's subtlest interaction.
 */
private class SearchDebouncer(private val handler: Handler) {
    private var pending: Runnable? = null

    /** Replaces any pending fire with [action] after [delayMillis]. */
    fun schedule(delayMillis: Long, action: () -> Unit) {
        cancel()
        val runnable = Runnable { action() }
        pending = runnable
        handler.postDelayed(runnable, delayMillis)
    }

    /** Drops the pending fire, if any. */
    fun cancel() {
        pending?.let { handler.removeCallbacks(it) }
        pending = null
    }
}
