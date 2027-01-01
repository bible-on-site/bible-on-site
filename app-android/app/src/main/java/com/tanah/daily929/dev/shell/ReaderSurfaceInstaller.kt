package com.tanah.daily929.dev.shell

import android.app.Activity
import android.os.Handler
import com.tanah.daily929.dev.calendar.LearningDateResolver
import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
import com.tanah.daily929.dev.reader.ui.PerekReaderController
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.reader.ui.ReaderLandingTarget
import com.tanah.daily929.dev.reader.ui.perushim.PerushimSheetInteraction
import com.tanah.daily929.dev.restoration.ReaderLaunchResolution
import com.tanah.daily929.dev.search.SearchResult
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
    var onOpenSearchResult: (SearchResult) -> Unit = {}

    /**
     * Builds the reader surface for [route] with its launch resolution
     * applied — the caller only adds it to the view hierarchy.
     */
    fun createSurface(route: ShellRoute.PerekReader): PerekReaderSurface? {
        val catalog = state.catalog
        val prefs = state.preferences
        val environments = state.perushimEnvironment?.let { perushim ->
            state.recitationEnvironment?.let { recitation ->
                PerekReaderSurface.Environments(perushim, recitation, state.searchEnvironment)
            }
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
            environments = environments,
        )
        installCallbacks(surface)
        surface.analytics.begin()
        val resolution = resolveReaderLaunch(route)
        val restoration = applyRestoration(surface, resolution)
        val pasukLanding = resolution.pasukNumber?.let { pasukNumber ->
            ReaderLandingTarget.Pasuk(
                pasukNumber,
                resolution.pasukAnchorFractionMilli,
                resolution.pasukAnchorCopyIndex,
            )
        }
        surface.openLandingAt(
            resolution.perekId,
            restoration.searchPerushLanding ?: pasukLanding,
            resolution.segmentRange,
        )
        restoreTransientOverlays(surface, restoration.interaction)
        // Initial navigation intentionally clears selection like any perek change;
        // the restored logical selection belongs to the resolved perek and is applied after it.
        controller.restoreSelection(restoration.selectedPasukNums)
        surface.recitation.pendingSnapshot = state.recitationRestore?.takeIf {
            it.perekId == resolution.perekId && resolution.source != ReaderLaunchResolution.Source.DEEP_LINK
        }
        state.recitationRestore = null
        surface.recitation.refresh()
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

            override fun onOpenSearchResult(result: SearchResult) =
                this@ReaderSurfaceInstaller.onOpenSearchResult(result)
        }
    }

    /**
     * Consumes the pending exact landing once, reads the reader interaction handoff,
     * and primes the surface before content load. The outcome carries the exact
     * commentary hit when this reader launch belongs to a global-search perush result,
     * plus the logical selection recreation restores after the initial navigation clears it.
     */
    private fun applyRestoration(
        surface: PerekReaderSurface,
        resolution: ReaderLaunchResolution.Resolution,
    ): RestorationOutcome {
        val searchPerushLanding = state.pendingSearchReaderPerushLanding
            ?.takeIf { it.pasukNumber == resolution.pasukNumber }
        state.pendingSearchReaderPerushLanding = null
        val interaction = state.readerInteractionRestore
        state.readerInteractionRestore = null
        restoreInteraction(surface, interaction)
        if (searchPerushLanding != null) {
            // Global-search commentary hits carry their exact note identity, but the
            // chapter initially renders the session's ordinary selection. Reveal the
            // hit through the same bounded search-selection policy before the payload
            // load starts, or the landing probe would never find its inline block.
            surface.perushimFeature.showPerushForSearch(searchPerushLanding.perushId)
        }
        state.navigationModel.updateCurrentReaderTarget(
            perekId = resolution.perekId,
            pasukAnchor = resolution.pasukNumber?.let { pasukNumber ->
                PasukViewportAnchor(
                    pasukNum = pasukNumber,
                    intraPasukFractionMilli = resolution.pasukAnchorFractionMilli,
                    copyIndex = resolution.pasukAnchorCopyIndex,
                )
            },
            articleId = resolution.articleId,
            preserveSegment = true,
        )
        return RestorationOutcome(
            searchPerushLanding = searchPerushLanding,
            selectedPasukNums = interaction?.selectedPasukNums.orEmpty(),
            interaction = interaction,
        )
    }

    /** The restoration payloads createSurface applies around the initial navigation. */
    private data class RestorationOutcome(
        val searchPerushLanding: ReaderLandingTarget.Perush?,
        val selectedPasukNums: List<Int>,
        val interaction: ReaderInteractionRestore?,
    )

    /** Reopens the foreground reader chrome after navigation establishes the search's corpus scope. */
    private fun restoreTransientOverlays(surface: PerekReaderSurface, interaction: ReaderInteractionRestore?) {
        if (interaction == null) return
        if (interaction.searchOpen) {
            surface.searchOverlay?.openRestored(interaction.searchQuery, interaction.focusedPasukNum)
        } else if (interaction.menuOpen) {
            surface.menu.showMenu()
        }
    }

    /** Mirrors user perek/pasuk movement back into the shell restoration model. */
    private fun bindNavigationState(surface: PerekReaderSurface, controller: PerekReaderController) {
        controller.onUserPerekNavigation = { perekId ->
            state.navigationModel.updateCurrentReaderTarget(
                perekId = perekId,
                pasukAnchor = null,
                articleId = null,
            )
        }
        surface.onPasukPositionChanged = { perekId, anchor ->
            state.navigationModel.updateCurrentReaderTarget(
                perekId = perekId,
                pasukAnchor = anchor,
                articleId = null,
                preserveSegment = true,
            )
        }
    }

    /** Restores transient commentary chrome that must be present before the first payload render. */
    private fun restoreInteraction(surface: PerekReaderSurface, interaction: ReaderInteractionRestore?) {
        if (interaction == null) return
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
