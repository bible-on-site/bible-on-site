package com.tanah.daily929.dev.search

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.network.ReaderGraphQLService
import com.tanah.daily929.dev.network.SearchTanahpediaEntriesOperation
import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore
import com.tanah.daily929.dev.reader.perushim.AndroidPerushimEnvironment
import com.tanah.daily929.dev.search.index.AndroidSearchIndexConnection
import com.tanah.daily929.dev.search.index.AndroidSearchIndexContentSources
import com.tanah.daily929.dev.search.index.SearchIndexEngine
import com.tanah.daily929.dev.startup.StarterSnapshotCache
import java.io.File
import java.util.concurrent.BlockingQueue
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

    /** The durable recent-searches store. */
    val history = SearchHistory(
        readStored = { preferenceStore.getString(SearchHistoryLogic.STORAGE_KEY, "").ifEmpty { null } },
        writeStored = { value -> preferenceStore.putString(SearchHistoryLogic.STORAGE_KEY, value) },
    )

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
     * starter once per process on the remote lane and persists it for offline
     * reuse. Failures are silent: the author kind simply serves no rows until
     * a later process succeeds, exactly the no-data-yet cache contract. The
     * failure boundary is deliberate: a failed fetch leaves the no-data-yet state.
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
                val cacheFile = File(applicationContext.filesDir, StarterSnapshotCache.CACHE_FILE_NAME)
                cacheFile.writeText(StarterSnapshotCache.render(snapshot))
            } catch (ex: Exception) {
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
            val connectivity = applicationContext.getSystemService(ConnectivityManager::class.java)
            val network = connectivity?.activeNetwork
            val capabilities = network?.let { connectivity.getNetworkCapabilities(it) }
            capabilities?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
        }
        controller.commentaryPackProbe = {
            !perushimEnvironment.notesService.isRemovedByUser && perushimEnvironment.notesService.hasLocalNotesFile
        }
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
                    thumbnailUrl = null,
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
        ): SearchRemoteMerge = SearchRemoteServices.startArticleSearch(
            service = graphQLService,
            phrase = phrase,
            limit = limit,
            remoteLane = remoteLane,
            completions = completions,
        )

        override fun startTanahpediaSearch(
            phrase: String,
            limit: Int,
            completions: BlockingQueue<SearchRemoteMerge>,
        ): SearchRemoteMerge = SearchRemoteServices.startTanahpediaSearch(
            executor = graphQLService?.let { service ->
                TanahpediaSearchExecutor { phrase, limit ->
                    service.searchTanahpediaEntries(phrase, limit)
                }
            },
            phrase = phrase,
            limit = limit,
            remoteLane = remoteLane,
            completions = completions,
        )
    }

    /** Closes shell-scoped resources — the engine connection and lanes. */
    fun close() {
        indexEngine.close()
        workerLane.shutdown()
        remoteLane.shutdown()
    }
}
