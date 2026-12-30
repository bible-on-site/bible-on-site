package com.tanah.daily929.dev.search

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.content.AndroidAtomicFileRename
import com.tanah.daily929.dev.content.AtomicTextFile
import com.tanah.daily929.dev.network.ReaderGraphQLService
import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore
import com.tanah.daily929.dev.reader.perushim.AndroidPerushimEnvironment
import com.tanah.daily929.dev.search.index.AndroidSearchIndexConnection
import com.tanah.daily929.dev.search.index.AndroidSearchIndexContentSources
import com.tanah.daily929.dev.search.index.SearchIndexEngine
import com.tanah.daily929.dev.startup.StarterSnapshotCache
import java.io.File
import java.util.concurrent.BlockingQueue
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.Executors

/**
 * Android composition edge of the search feature — one shell-scoped
 * environment owning the index engine, the versioned controller and the
 * service bindings. Lifetime mirrors the perushim environment: created at
 * shell scope, closed with it.
 *
 * Lane discipline: searches execute on a serialized worker lane; remote
 * GraphQL merges run on a small pool so a stalled request never occupies the
 * local pipeline — the exact concurrency contract of the reference.
 */
class AndroidSearchEnvironment(
    context: Context,
    /** The perushim environment the commentary pack integration reuses. */
    private val perushimEnvironment: AndroidPerushimEnvironment,
    /** The raw preference store history persists through. */
    preferenceStore: PreferenceKeyValueStore,
) {
    private val applicationContext = context.applicationContext
    private val prerequisiteListeners = CopyOnWriteArrayList<() -> Unit>()
    private val connectivityManager = applicationContext.getSystemService(ConnectivityManager::class.java)
    private var closed = false

    /** Network transitions are a prerequisite input of the open-search re-run contract. */
    private val networkCallback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) = notifyPrerequisitesPossiblyChanged()

        override fun onLost(network: Network) = notifyPrerequisitesPossiblyChanged()

        override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) =
            notifyPrerequisitesPossiblyChanged()
    }

    /** Pack lifecycle completion is the other prerequisite input of the same contract. */
    private val packLifecycleListener: () -> Unit = { notifyPrerequisitesPossiblyChanged() }

    /** The content-source edge — staged delivery, blob access, pack state. */
    val contentSources = AndroidSearchIndexContentSources(
        context = applicationContext,
        notesService = perushimEnvironment.notesService,
    )

    /** The FTS5 index engine over the cache-directory working file. */
    val indexEngine = SearchIndexEngine(
        connectionFactory = AndroidSearchIndexConnection.Factory,
        sources = contentSources,
        indexPath = File(
            applicationContext.cacheDir,
            AndroidSearchIndexContentSources.SEARCH_INDEX_FILE_NAME,
        ).absolutePath,
    )

    private val workerLane = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "search-worker").apply { isDaemon = true }
    }

    private val remoteLane = Executors.newCachedThreadPool { runnable ->
        Thread(runnable, "search-remote").apply { isDaemon = true }
    }

    /** The durable recent-searches store shared by every search surface. */
    val history = GlobalSearchHistory(preferenceStore)

    /** The versioned controller — the surface binds its listeners into Compose state. */
    val controller = SearchController(
        worker = workerLane,
        servicesFactory = { buildServices() },
        history = history,
    )

    /**
     * Creates an additional controller sharing the engine, lanes and history —
     * the in-reader floating search runs its own versioned pipeline instance
     * exactly like the reference's per-surface SearchViewModel.
     */
    fun createController(): SearchController {
        val created = SearchController(
            worker = workerLane,
            servicesFactory = { buildServices() },
            history = history,
        )
        created.networkProbe = controller.networkProbe
        created.commentaryPackProbe = controller.commentaryPackProbe
        return created
    }

    /** The GraphQL service binding — swapped in when the composition creates it. */
    @Volatile
    var graphQLService: ReaderGraphQLService? = null

    /** The catalog binding — swapped in when startup settles. */
    @Volatile
    var catalog: PerekCatalog? = null
        set(value) {
            field = value
            contentSources.catalog = value
        }

    /** The starter-snapshot binding — author rows for the author kind. */
    @Volatile
    var starterSnapshot: StarterSnapshotCache.StarterSnapshot? = null

    private val authorPrefetchStarted = java.util.concurrent.atomic.AtomicBoolean(false)

    /**
     * The lazy starter prefetch — the offline shell carries no sync slice, so
     * the first author-inclusive search with an unpopulated cache fetches the
     * starter on the remote lane and persists it for offline reuse. A failure
     * is silent and retryable at the next open/connectivity-regain signal;
     * concurrent duplicate prefetches remain suppressed by the in-flight flag.
     */
    @Suppress("TooGenericExceptionCaught")
    fun ensureAuthorsLoaded() {
        if (starterSnapshot?.authors?.isNotEmpty() == true) {
            return
        }
        val service = graphQLService
        if (service == null || !authorPrefetchStarted.compareAndSet(false, true)) {
            return
        }
        remoteLane.execute {
            try {
                val starter = service.getStarter()
                val snapshot = StarterSnapshotCache.StarterSnapshot(
                    perekArticlesCounters = starter.perekArticlesCounters,
                    authors = starter.authors.map { author ->
                        StarterSnapshotCache.CachedAuthor(author.id, author.name, author.details)
                    },
                )
                starterSnapshot = snapshot
                // Author rows arriving after the first keystroke are a search-input
                // transition too: observers re-run the open query exactly like a
                // regained prerequisite.
                notifyPrerequisitesPossiblyChanged()
                val cacheFile = File(applicationContext.filesDir, StarterSnapshotCache.CACHE_FILE_NAME)
                val existingPayload = cacheFile.takeIf { it.isFile }?.readText()
                AtomicTextFile.write(
                    cacheFile,
                    StarterSnapshotCache.renderPreservingUnknownFields(existingPayload, snapshot),
                    AndroidAtomicFileRename,
                )
            } catch (ex: Exception) {
                // A failed attempt must not pin the authors kind empty for the
                // rest of the process: the next explicit open or connectivity
                // regain may try again. A successful-but-empty snapshot stays
                // terminal because repeating the same request cannot help it.
                authorPrefetchStarted.set(false)
                System.err.println("Starter prefetch for author search failed: ${ex.message}")
            }
        }
    }

    /** Loads a previously persisted cache into memory — the composition calls this at shell scope. */
    fun loadPersistedSnapshot() {
        val cacheFile = File(applicationContext.filesDir, StarterSnapshotCache.CACHE_FILE_NAME)
        if (!cacheFile.isFile) {
            return
        }
        try {
            starterSnapshot = StarterSnapshotCache.parse(cacheFile.readText())
        } catch (_: java.io.IOException) {
            // A missing or unreadable cache degrades to no data yet.
        }
    }

    init {
        controller.networkProbe = {
            val network = connectivityManager?.activeNetwork
            val capabilities = network?.let { connectivityManager.getNetworkCapabilities(it) }
            capabilities?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
        }
        controller.commentaryPackProbe = { commentaryPackPotentiallyAvailable() }
        connectivityManager?.registerDefaultNetworkCallback(networkCallback)
        perushimEnvironment.notesService.events.addOperationCompletedListener(packLifecycleListener)
        perushimEnvironment.notesService.events.addDownloadStateListener(packLifecycleListener)
    }

    /** Registers a prerequisite-change observer; callers own removal and receive callbacks on the source lane. */
    fun addPrerequisiteChangedListener(listener: () -> Unit) {
        prerequisiteListeners.addIfAbsent(listener)
    }

    /** Removes a previously registered prerequisite-change observer. */
    fun removePrerequisiteChangedListener(listener: () -> Unit) {
        prerequisiteListeners.remove(listener)
    }

    private fun notifyPrerequisitesPossiblyChanged() {
        for (listener in prerequisiteListeners) {
            listener()
        }
    }

    /**
     * Defensive commentary prerequisite probe: only a determined missing or
     * deliberately removed pack disables the kind. A pending download or an
     * undetermined validation state keeps the user's selected intent active.
     */
    private fun commentaryPackPotentiallyAvailable(): Boolean {
        val availability = runCatching {
            perushimEnvironment.notesService.refreshAvailability()
        }.getOrDefault(com.tanah.daily929.dev.reader.perushim.PerushimNotesAvailability.NOT_DETERMINED)
        return availability != com.tanah.daily929.dev.reader.perushim.PerushimNotesAvailability.MISSING &&
            availability != com.tanah.daily929.dev.reader.perushim.PerushimNotesAvailability.REMOVED_BY_USER
    }

    private fun buildServices(): SearchServices = object : SearchServices {
        override val indexEngine: SearchIndexEngine = this@AndroidSearchEnvironment.indexEngine
        override val catalog: PerekCatalog? get() = this@AndroidSearchEnvironment.catalog

        override fun networkProbe(): Boolean = controller.networkProbe()

        override fun commentaryPackProbe(): Boolean = controller.commentaryPackProbe()

        override fun authors(): List<SearchAuthorRow> =
            starterSnapshot?.authors.orEmpty().map { author ->
                SearchAuthorRow(
                    id = author.id,
                    name = author.name,
                    details = author.details,
                    thumbnailUrl = SearchResult.authorImageUrlFor(author.id),
                )
            }

        override fun commentaryPriorities(): Map<Int, Int> =
            perushimEnvironment.catalogService.allPerushim().associate { it.id to it.priority }

        override fun perushName(perushId: Int): String? =
            perushimEnvironment.catalogService.allPerushim().firstOrNull { it.id == perushId }?.name

        override fun startArticleSearch(
            phrase: String,
            limit: Int,
            completions: BlockingQueue<SearchRemoteMerge>,
            isCancelled: () -> Boolean,
        ): SearchRemoteMerge = SearchRemoteServices.startArticleSearch(
            service = graphQLService,
            request = SearchRemoteRequest(phrase, limit, remoteLane, completions, isCancelled),
        )

        override fun startTanahpediaSearch(
            phrase: String,
            limit: Int,
            completions: BlockingQueue<SearchRemoteMerge>,
            isCancelled: () -> Boolean,
        ): SearchRemoteMerge = SearchRemoteServices.startTanahpediaSearch(
            executor = graphQLService?.let { service ->
                TanahpediaSearchExecutor { searchPhrase, searchLimit, cancellationProbe ->
                    service.searchTanahpediaEntries(searchPhrase, searchLimit, cancellationProbe)
                }
            },
            request = SearchRemoteRequest(phrase, limit, remoteLane, completions, isCancelled),
        )
    }

    /** Closes shell-scoped resources — observers, the engine connection and lanes. */
    fun close() {
        if (closed) {
            return
        }
        closed = true
        connectivityManager?.unregisterNetworkCallback(networkCallback)
        perushimEnvironment.notesService.events.removeOperationCompletedListener(packLifecycleListener)
        perushimEnvironment.notesService.events.removeDownloadStateListener(packLifecycleListener)
        prerequisiteListeners.clear()
        indexEngine.close()
        workerLane.shutdown()
        remoteLane.shutdown()
    }
}
