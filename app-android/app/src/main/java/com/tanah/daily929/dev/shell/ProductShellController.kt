package com.tanah.daily929.dev.shell

import android.content.Intent
import android.net.ConnectivityManager
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.tanah.daily929.dev.diagnostics.AndroidPlatformDiagnostics
import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.preferences.AndroidPreferenceKeyValueStore
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.BookmarkNameStore
import com.tanah.daily929.dev.reader.perushim.AndroidPerushimEnvironment
import com.tanah.daily929.dev.recitation.AndroidRecitationEnvironment
import com.tanah.daily929.dev.recitation.RecitationSessionSnapshot
import com.tanah.daily929.dev.reminders.DailyReminderScheduler
import com.tanah.daily929.dev.search.AndroidSearchEnvironment
import com.tanah.daily929.dev.restoration.ShellStateSnapshot
import com.tanah.daily929.dev.shell.preferences.PerushimPackInteraction
import com.tanah.daily929.dev.startup.AndroidForegroundConnectivity
import com.tanah.daily929.dev.startup.StarterSnapshotCache
import com.tanah.daily929.dev.startup.StartupPipeline
import com.tanah.daily929.dev.sync.ReconnectSyncCoordinator
import com.tanah.daily929.dev.sync.SyncStampingPreferenceStore
import com.tanah.daily929.dev.sync.androidPreferencesSyncLane
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel

/**
 * The product shell's composition root — wires the startup pipeline, the
 * navigator, the deep-link router, and the Back pipeline around the shared
 * [ShellState]. All behavioral decisions live in the pure collaborators; this
 * class only binds platform edges (threads, intents, lifecycle). Rendering is
 * declarative Compose state rather than imperative view hierarchy mutation.
 */
internal class ProductShellController(
    private val activity: ProductShellActivity,
    private val recreationId: String,
) {
    private val handler = Handler(Looper.getMainLooper())
    private val background: ExecutorService = Executors.newFixedThreadPool(BACKGROUND_THREADS)
    private val bookmarkNamesFile = File(activity.filesDir, BookmarkNameStore.FILE_NAME)
    private val syncStore = SyncStampingPreferenceStore(
        AndroidPreferenceKeyValueStore(activity),
        bookmarkNamesFile = bookmarkNamesFile,
        onLocalEdit = {
            handler.post { if (!destroyed && state.startupComplete) preferenceSync.onLocalEdit() }
        },
    )
    private val syncLane = androidPreferencesSyncLane(activity.applicationContext) { syncStore.deviceId }
    private val syncScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private val preferenceSync: ShellPreferenceSync = ShellPreferenceSync(
        syncScope,
        ReconnectSyncCoordinator(
            preferences = syncStore,
            cloud = syncLane.cloud,
            onPreferencesApplied = { handler.post { if (!destroyed) state.preferences?.notifyRemoteChanged() } },
            authenticatedUid = syncLane.authenticatedUid,
            ensureAuthenticated = syncLane.ensureAuthenticated,
        ),
        onFailure = { Log.w("ProductShell", "Preference sync failed; keeping local changes pending", it) },
    )
    private val reminders = DailyReminderScheduler(activity, syncStore)
    private val reminderCatalog get() = CatalogLanePayload(state.catalog, state.schedule)
    val connectivity = AndroidForegroundConnectivity(
        checkNotNull(activity.getSystemService(ConnectivityManager::class.java)),
        handler,
    ) {
        refreshAppData(reconnect = true)
        preferenceSync.onReconnect()
        Log.i("ProductShell", "Connectivity restored; refreshing app data")
    }

    /** Shared observable shell state rendered by the Compose root. */
    val state: ShellState = ShellState(syncStore)

    /** The shell's single navigation coordinator. */
    lateinit var navigator: ShellNavigator
        private set

    /** The shell's single Back-consumption pipeline. */
    lateinit var backPipeline: ShellBackPipeline
        private set

    private lateinit var linkRouter: DeepLinkRouter
    private var coldStartLinkPending = false
    private var destroyed = false

    /** Restores state, wires collaborators, and starts cold-start orchestration. */
    fun onCreate(savedInstanceState: Bundle?) {
        val perushimEnvironment = AndroidPerushimEnvironment(activity)
        state.perushimEnvironment = perushimEnvironment
        state.recitationEnvironment = AndroidRecitationEnvironment(activity)
        state.perushimPackInteraction = PerushimPackInteraction(perushimEnvironment, handler, background)
        val searchEnvironment = AndroidSearchEnvironment(
            context = activity,
            perushimEnvironment = perushimEnvironment,
            preferenceStore = AndroidPreferenceKeyValueStore(activity),
        )
        searchEnvironment.loadPersistedSnapshot()
        state.searchEnvironment = searchEnvironment
        navigator = ShellNavigator(state, handler, background)
        navigator.featuredBinder = FeaturedCardBinder(activity, state, handler, background) { perekId ->
            navigator.pushUser(
                ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = perekId),
            )
        }
        backPipeline = ShellBackPipeline(activity, state, navigator)
        linkRouter = DeepLinkRouter(state, navigator)
        state.articleFeature = ShellArticles(activity, state, handler, background, navigator, linkRouter)
        state.suppressStartupLoading = savedInstanceState?.let {
            it.getBoolean(STATE_STARTUP_COMPLETED) && it.getString(STATE_STARTUP_RECREATION_ID) == recreationId
        } == true
        restoreInstanceState(savedInstanceState)
        if (savedInstanceState == null) {
            AppLink.parse(activity.intent?.dataString)?.let { target ->
                state.linkChannel.store(target)
                coldStartLinkPending = true
            }
        }
        val lane = StartupPipeline.Lane { work -> background.execute(work) }
        val pipeline = StartupPipeline(catalogLane = lane, snapshotLane = lane)
        pipeline.start(
            catalogReads = listOf(activity.startupCatalogRead()),
            snapshotReads = ShellStartupBinder.snapshotReads(activity, syncStore),
            completionEdge = StartupPipeline.Lane { work -> handler.post(work) },
        ) { catalogOutcomes, snapshotOutcomes ->
            onStartupComplete(catalogOutcomes.firstOrNull(), snapshotOutcomes)
        }
    }

    /** The activity's platform Back callback funnels into the shell pipeline. */
    fun handleBackPress() = backPipeline.handleBackPress()

    /** Records or clears live platform predictive-back progress for the rendered shell surface. */
    fun setPredictiveBackProgress(progress: Float, edgeDirection: Float) {
        state.predictiveBackProgress = progress
        state.predictiveBackEdgeDirection = edgeDirection
    }

    /** Rechecks app data and pending preference sync on foreground entry. */
    fun onResume() {
        if (!state.startupComplete) return
        refreshAppData()
        preferenceSync.onForegroundResumed()
        if (state.navigationModel.currentRoute() is ShellRoute.Home) {
            navigator.featuredBinder?.bind()
        }
    }

    private fun refreshAppData(reconnect: Boolean = false) {
        state.articleFeature?.refresh(reconnect)
        reminderCatalog.let { snapshot -> reminders.refresh({ snapshot }) }
    }

    /** Deep links arriving while the shell runs route through the running-channel path. */
    fun onNewIntent(intent: Intent) {
        val target = AppLink.parse(intent.dataString) ?: return
        if (state.startupComplete) {
            linkRouter.route(target)
        } else {
            state.linkChannel.store(target)
            coldStartLinkPending = true
        }
    }

    /** Serializes navigation, transient shell surfaces, and any still-undelivered link for recreation. */
    fun onSaveInstanceState(outState: Bundle) {
        outState.putBoolean(STATE_STARTUP_COMPLETED, state.startupComplete)
        outState.putString(STATE_STARTUP_RECREATION_ID, recreationId)
        outState.putString(
            STATE_NAV_STACK,
            ShellStateSnapshot.serialize(
                stack = state.navigationModel.stackSnapshot(),
                indexPickerVisible = state.indexPickerVisible,
                exitPromptVisible = state.exitPromptVisible,
                readerArticlesOpen = state.readerArticlesOpen,
            ),
        )
        outState.putString(STATE_LEARNING_CALENDAR, state.learningCalendar.save())
        state.linkChannel.pendingTarget()?.let { target ->
            outState.putString(STATE_PENDING_LINK, ShellStateSnapshot.serializePendingTarget(target))
        }
        val interaction = state.readerSurface?.let { surface ->
            val (sheetOpen, sheetQuery, sheetScrollY) = surface.perushimChrome.sheetInteractionState()
            ReaderInteractionRestore(
                sheetOpen = sheetOpen,
                sheetQuery = sheetQuery,
                sheetScrollY = sheetScrollY,
                focusedPasukNum = surface.perushimChrome.focusedPasuk.overlay.focusedPasukNum.takeIf { it > 0 },
                checkedPerushim = surface.perushimFeature.currentSnapshot.checkedPerushim.toList(),
                selectedPasukNums = surface.controller.selectedPasukNums.toList(),
            )
        } ?: state.readerInteractionRestore
        if (interaction != null) {
            outState.putString(
                STATE_READER_INTERACTION,
                interaction.serialize(),
            )
        }
        val recitation = state.readerSurface?.recitation?.sessionSnapshot ?: state.recitationRestore
        if (recitation != null) {
            outState.putString(STATE_RECITATION, recitation.encode())
            outState.putString(STATE_RECREATION_ID, recreationId)
        }
    }

    /** Releases the background lanes and the featured card's dated refresh. */
    fun onDestroy() {
        destroyed = true
        syncScope.cancel()
        navigator.featuredBinder?.close()
        state.readerSurface?.release()
        state.readerSurface = null
        state.perushimEnvironment?.close()
        state.perushimEnvironment = null
        state.recitationEnvironment?.close()
        state.recitationEnvironment = null
        state.searchEnvironment?.close()
        state.searchEnvironment = null
        background.shutdown()
    }

    private fun onStartupComplete(
        catalogOutcome: StartupPipeline.ReadOutcome<CatalogLanePayload>?,
        snapshotOutcomes: List<StartupPipeline.ReadOutcome<Any?>>,
    ) {
        if (destroyed) {
            return
        }
        val payload = (catalogOutcome as? StartupPipeline.ReadOutcome.Ready)?.value
        state.catalog = payload?.catalog
        if (state.catalog == null) {
            // A restored picker must never become an invisible Back-consuming surface
            // when startup degrades to no catalog.
            state.indexPickerVisible = false
        }
        state.schedule = payload?.schedule
        state.preferences = (snapshotOutcomes.getOrNull(0) as? StartupPipeline.ReadOutcome.Ready)
            ?.value as? AppPreferences
            ?: AppPreferences(syncStore, bookmarkNamesFile)
                .apply { diagnosticLogger = AndroidPlatformDiagnostics.createLogger() }
        state.starterSnapshot = (snapshotOutcomes.getOrNull(1) as? StartupPipeline.ReadOutcome.Ready)
            ?.value as? StarterSnapshotCache.StarterSnapshot
        state.searchEnvironment?.let { environment ->
            environment.catalog = state.catalog
            if (environment.starterSnapshot == null) {
                environment.starterSnapshot = state.starterSnapshot
            }
            if (environment.graphQLService == null) {
                environment.graphQLService = runCatching {
                    activity.articleService
                        ?: com.tanah.daily929.dev.composition.AndroidReaderGraphQLFactory.create(activity)
                }.getOrNull()
            }
        }
        // Preference changes are live shell input: the masora grid reflows and
        // the featured card re-reads the mode-dependent resolution copy.
        state.preferences?.addChangeListener {
            handler.post {
                if (!destroyed) state.refreshPreferences { navigator.featuredBinder?.bind() }
            }
        }
        // Startup always completes — even fully degraded — and swaps away from loading.
        state.startupComplete = true
        connectivity.onStartupComplete()
        preferenceSync.onStartupComplete()
        navigator.renderCurrentRoute()
        refreshAppData()
        if (coldStartLinkPending) {
            coldStartLinkPending = false
            state.linkChannel.pendingTarget()?.let { linkRouter.route(it) }
        }
    }

    private fun restoreInstanceState(savedInstanceState: Bundle?) {
        state.learningCalendar.restore(savedInstanceState?.getString(STATE_LEARNING_CALENDAR))
        val payload = savedInstanceState?.getString(STATE_NAV_STACK)
        val navigationSnapshot = ShellStateSnapshot.deserialize(payload)
        if (navigationSnapshot != null) {
            for (route in navigationSnapshot.routes) {
                state.navigationModel.push(route)
            }
            state.indexPickerVisible = navigationSnapshot.indexPickerVisible
            state.exitPromptVisible = navigationSnapshot.exitPromptVisible
            state.readerArticlesOpen = navigationSnapshot.readerArticlesOpen
            backPipeline.restoreExitPromptIfVisible()
        }
        val target = ShellStateSnapshot.deserializePendingTarget(savedInstanceState?.getString(STATE_PENDING_LINK))
        if (target != null) {
            state.linkChannel.store(target)
            coldStartLinkPending = true
        }
        state.readerInteractionRestore =
            navigationSnapshot?.restoreReaderInteraction(savedInstanceState?.getString(STATE_READER_INTERACTION))
        if (navigationSnapshot?.routes?.lastOrNull() is ShellRoute.PerekReader) {
            val playback = RecitationSessionSnapshot.decode(savedInstanceState?.getString(STATE_RECITATION))
            val sameActivity = savedInstanceState?.getString(STATE_RECREATION_ID) == recreationId
            state.recitationRestore = playback?.forRecreation(sameActivity)
        }
    }

    private companion object {
        private const val STATE_STARTUP_COMPLETED = "shell.startupComplete"
        private const val STATE_STARTUP_RECREATION_ID = "shell.startupRecreationId"
        private const val STATE_NAV_STACK = "shell.navStack"
        private const val STATE_LEARNING_CALENDAR = "shell.learningCalendar"
        private const val STATE_PENDING_LINK = "shell.pendingLink"
        private const val STATE_READER_INTERACTION = "reader.interaction"
        private const val STATE_RECITATION = "reader.recitation"
        private const val STATE_RECREATION_ID = "reader.recreationId"
        private const val BACKGROUND_THREADS = 2
    }
}
