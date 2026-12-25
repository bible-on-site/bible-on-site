package com.tanah.daily929.dev.search.ui

import android.os.Handler
import android.os.Looper
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.search.AndroidSearchEnvironment
import com.tanah.daily929.dev.search.SearchKind
import com.tanah.daily929.dev.search.SearchResult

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
class SearchScreenState(
    environment: AndroidSearchEnvironment,
    /** Result-tap navigation sink — the shell routes by result kind. */
    private val onNavigate: (SearchResult) -> Unit,
    /** The perushim-download navigation sink — the availability link row invokes it. */
    val onOpenPerushimDownload: () -> Unit,
    /** The controller instance — the global surface uses the environment's, the in-reader bar its own scoped one. */
    private val controller: com.tanah.daily929.dev.search.SearchController = environment.controller,
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val environment = environment

    /** The live query text. */
    var query by mutableStateOf("")
        private set

    /** Visible results — empty while typing or when nothing matched. */
    var results by mutableStateOf<List<SearchResult>>(emptyList())
        private set

    /** True while a search version executes. */
    var isLoading by mutableStateOf(false)
        private set

    /** Failure copy, empty when healthy. */
    var errorMessage by mutableStateOf("")
        private set

    /** Availability explanation copy, empty when every selected kind can serve. */
    var availabilityMessage by mutableStateOf("")
        private set

    /** True when the availability copy invites the perushim-pack download. */
    var showPerushimDownloadLink by mutableStateOf(false)
        private set

    /** Persisted recent searches — re-read whenever the query empties. */
    var recentSearches by mutableStateOf<List<String>>(emptyList())
        private set

    /** Enabled kinds mirror — the filter sheet reads and writes through the controller. */
    val filters = controller.filters

    /** Catalog-backed sefer-name lookup — the composition installs it for the books sheet. */
    var seferNameLookup: ((Int) -> String?)? = null

    /** Whether the results panel is open — the floating-bar contract. */
    var isPanelOpen by mutableStateOf(false)
        private set

    /** Input placeholder — the reader scope sets it to the current unit source. */
    var placeholder by mutableStateOf(SearchCopy.PLACEHOLDER)

    private val debouncer = SearchDebouncer(mainHandler)

    init {
        controller.publicationListener = { publication ->
            mainHandler.post {
                results = publication.results
                availabilityMessage = publication.availabilityMessage
                showPerushimDownloadLink = publication.showPerushimDownloadLink
            }
        }
        controller.loadingListener = { loading ->
            mainHandler.post { isLoading = loading }
        }
        controller.errorListener = { message ->
            mainHandler.post { errorMessage = message }
        }
        recentSearches = controller.history.entries
    }

    /** Opens the panel and focuses the input — the navigation-button contract. */
    fun open() {
        isPanelOpen = true
        environment.ensureAuthorsLoaded()
    }

    /** Closes the panel — superseded searches never publish again. */
    fun close() {
        isPanelOpen = false
        cancelDebounce()
        controller.cancelInFlight()
    }

    /** Every keystroke: update, clear, debounce — exactly the reference ordering. */
    fun onQueryChange(text: String) {
        query = text
        results = emptyList()
        availabilityMessage = ""
        if (text.isBlank()) {
            recentSearches = controller.history.entries
        }
        scheduleSearch(DEBOUNCE_MILLIS)
    }

    /** Submit — remember in history and search immediately. */
    fun submit() {
        if (query.isNotBlank()) {
            controller.history.record(query)
        }
        scheduleSearch(0)
    }

    /** Filter toggles re-run the open search immediately. */
    fun onFiltersChanged() {
        scheduleSearch(0)
    }

    /** A regained prerequisite re-runs the open search — called when connectivity or pack state flips. */
    fun onPrerequisiteRegained() {
        if (isPanelOpen && query.isNotBlank() && controller.hasRegainedAvailableKind()) {
            scheduleSearch(0)
        }
    }

    /** History-row tap — the phrase loads into the input and searches. */
    fun selectRecent(phrase: String) {
        query = phrase
        scheduleSearch(0)
    }

    /** Result tap — remember, cancel in-flight, navigate. */
    fun selectResult(result: SearchResult) {
        if (query.isNotBlank()) {
            controller.history.record(query)
        }
        cancelDebounce()
        controller.cancelInFlight()
        onNavigate(result)
    }

    /** Result ordering preference. */
    var sorting: com.tanah.daily929.dev.search.SearchSort
        get() = controller.sorting
        set(value) {
            controller.sorting = value
            scheduleSearch(0)
        }

    /** Result limit — clamped in the pipeline. */
    var resultsLimit: Int
        get() = controller.resultsLimit
        set(value) {
            controller.resultsLimit = value
            scheduleSearch(0)
        }

    private fun scheduleSearch(delayMillis: Long) {
        debouncer.cancel()
        if (!isPanelOpen || query.isBlank()) {
            controller.cancelInFlight()
            return
        }
        debouncer.schedule(delayMillis) {
            controller.search(query)
        }
    }

    private fun cancelDebounce() = debouncer.cancel()

    /** Detaches listeners — the composition disposes with the screen. */
    fun dispose() {
        cancelDebounce()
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
