package com.tanah.daily929.dev.shell

import android.app.Activity
import android.os.Handler
import com.tanah.daily929.dev.calendar.LearningDateResolver
import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.reader.ui.PerekReaderController
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.reader.ui.perushim.PerushimSheetInteraction
import com.tanah.daily929.dev.restoration.ReaderLaunchResolution
import java.util.concurrent.ExecutorService
import java.util.TimeZone

/**
 * The reader surface's construction and launch-resolution wiring — extracted
 * from the navigator so each collaborator stays small and the resolution
 * chain remains a pure tested unit the Android edge only assembles.
 */
internal class ReaderSurfaceInstaller(
    private val activity: Activity,
    private val state: ShellState,
    private val handler: Handler,
    private val background: ExecutorService,
) {
    /** The picker-opening callback the surface's title button invokes — wired by the navigator. */
    var onOpenPicker: () -> Unit = {}

    /** Preferences navigation requested by the sheet download affordance. */
    var onOpenPerushimDownloadPreferences: () -> Unit = {}

    /** Native perek navigation requested by an in-app commentary link. */
    var onOpenPerekLink: (AppLink.Target) -> Unit = {}

    /** Shell navigation requested by a chapter-search result outside the inline reader corpus. */
    var onOpenSearchResult: (com.tanah.daily929.dev.search.SearchResult) -> Unit = {}

    /**
     * Builds the reader surface for [route] with its launch resolution
     * applied — the caller only adds it to the view hierarchy.
     */
    fun createSurface(route: ShellRoute.PerekReader): PerekReaderSurface? {
        val catalog = state.catalog
        val prefs = state.preferences
        val environments = state.perushimEnvironment?.let { perushim ->
            state.recitationEnvironment?.let { recitation -> perushim to recitation }
        }
        if (catalog == null || prefs == null || environments == null) {
            return null
        }
        val controller = PerekReaderController(activity, handler, background, prefs, catalog)
        val surface = PerekReaderSurface(
            context = activity,
            controller = controller,
            preferences = prefs,
            handler = handler,
            background = background,
            perushimEnvironment = environments.first,
            recitationEnvironment = environments.second,
            searchEnvironment = state.searchEnvironment,
        )
        installCallbacks(surface)
        val resolution = resolveReaderLaunch(route)
        applyRestoration(surface, resolution)
        surface.openAt(resolution.perekId, userInitiated = false)
        bindNavigationState(surface, controller)
        return surface
    }

    /** Wires the surface's outward user intents into the navigator-owned callbacks. */
    private fun installCallbacks(surface: PerekReaderSurface) {
        surface.callbacks = object : PerekReaderSurface.Callbacks {
            override fun onOpenPicker() = this@ReaderSurfaceInstaller.onOpenPicker()
            override fun todaysPerekId(): Int = resolveTodaysPerekId()
            override fun onOpenPerushimDownloadPreferences() =
                this@ReaderSurfaceInstaller.onOpenPerushimDownloadPreferences()

            override fun onOpenPerekLink(target: AppLink.Target) =
                this@ReaderSurfaceInstaller.onOpenPerekLink(target)

            override fun onOpenSearchResult(result: com.tanah.daily929.dev.search.SearchResult) =
                this@ReaderSurfaceInstaller.onOpenSearchResult(result)
        }
    }

    /** Consumes pending landing/interaction payloads exactly once and primes the surface before content load. */
    private fun applyRestoration(surface: PerekReaderSurface, resolution: ReaderLaunchResolution.Resolution) {
        val searchPerushLanding = state.pendingSearchReaderPerushLanding
            ?.takeIf { it.pasukNumber == resolution.pasukNumber }
        state.pendingSearchReaderPerushLanding = null
        if (searchPerushLanding != null) {
            surface.pendingReaderLanding = searchPerushLanding
        } else {
            surface.pendingPasukLanding = resolution.pasukNumber
        }
        val interaction = state.readerInteractionRestore
        state.readerInteractionRestore = null
        if (interaction != null) {
            surface.perushimFeature.restoreCheckedPerushim(interaction.checkedPerushim)
            surface.pendingFocusedPasuk = interaction.focusedPasukNum
            surface.perushimChrome.restoreSheet(
                PerushimSheetInteraction(
                    open = interaction.sheetOpen,
                    query = interaction.sheetQuery,
                    listScrollY = interaction.sheetScrollY,
                ),
            )
        }
        if (searchPerushLanding != null) {
            // Global-search commentary hits carry their exact note identity, but the
            // chapter initially renders the session's ordinary selection. Reveal the
            // hit through the same bounded search-selection policy before the payload
            // load starts, or the landing probe would never find its inline block.
            surface.perushimFeature.showPerushForSearch(searchPerushLanding.perushId)
        }
        state.navigationModel.updateCurrentReaderTarget(
            perekId = resolution.perekId,
            pasukNumber = resolution.pasukNumber,
            articleId = resolution.articleId,
        )
    }

    /** Mirrors user perek/pasuk movement back into the shell restoration model. */
    private fun bindNavigationState(surface: PerekReaderSurface, controller: PerekReaderController) {
        controller.onUserPerekNavigation = { perekId ->
            state.navigationModel.updateCurrentReaderTarget(
                perekId = perekId,
                pasukNumber = null,
                articleId = null,
            )
        }
        surface.onPasukPositionChanged = { perekId, pasukNum ->
            state.navigationModel.updateCurrentReaderTarget(
                perekId = perekId,
                pasukNumber = pasukNum,
                articleId = null,
            )
        }
    }

    /** The launch-chain input assembly — pending links consume exactly once, here. */
    private fun resolveReaderLaunch(route: ShellRoute.PerekReader): ReaderLaunchResolution.Resolution {
        val prefs = state.preferences
        val input = ReaderLaunchResolution.Input(
            pendingLinkTarget = state.linkChannel.consume(),
            perekToLoadMode = prefs?.perekToLoad ?: 0,
            lastLearntPerek = prefs?.lastLearntPerek,
            todaysPerekId = resolveTodaysPerekId(),
        )
        return ReaderLaunchResolution.resolveRoute(route, input)
    }

    /** Today's scheduled perek — the Jerusalem-clock learning date through the schedule. */
    private fun resolveTodaysPerekId(): Int {
        val schedule = state.schedule ?: return 1
        val timezone = TimeZone.getTimeZone(LearningDateResolver.JERUSALEM_TIMEZONE_ID)
        val nowUtc = System.currentTimeMillis()
        val hebrewDate = LearningDateResolver.learningHebrewDate(nowUtc) { utcMillis ->
            timezone.getOffset(utcMillis).toLong()
        }
        return schedule.todaysPerekId(hebrewDate.toDateNumber())
    }
}
