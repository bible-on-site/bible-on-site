package com.tanah.daily929.dev.reader.ui

import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.compose.ui.platform.ComposeView
import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.search.AndroidSearchEnvironment
import com.tanah.daily929.dev.search.PasukSearchResult
import com.tanah.daily929.dev.search.PerushSearchResult
import com.tanah.daily929.dev.search.SearchContentScope
import com.tanah.daily929.dev.search.SearchKind
import com.tanah.daily929.dev.search.SearchResult
import com.tanah.daily929.dev.search.ui.SearchScreen
import com.tanah.daily929.dev.search.ui.SearchScreenState

/**
 * The in-reader floating chapter search — a Compose overlay painted above
 * every other reader overlay. The controller keeps the reference's focused
 * kind scope across entries while its corpus narrows to the displayed perek,
 * or to the focused pasuk when deep reading is active. Results land in the
 * native page through the frame-verified exact-match landing rather than a
 * one-shot scroll, and the overlay owns Back while it is open.
 */
internal class ReaderSearchOverlay(
    private val surface: PerekReaderSurface,
    private val environment: AndroidSearchEnvironment,
) {
    private var composeView: ComposeView? = null
    private var state: SearchScreenState? = null

    /** The reader-owned controller survives close/reopen so scoped kind memory survives exactly like the reference. */
    private val scopedController = environment.createController()

    /** Whether the overlay is open — the surface's Back pipeline asks first. */
    val isOpen: Boolean
        get() = composeView != null

    /** Opens the search over the reader — idempotent while already open. */
    fun open() {
        if (composeView != null) {
            return
        }
        val focusedPasuk = surface.perushimChrome.focusedPasuk.overlay
            .takeIf { it.isShowing }
            ?.focusedPasukNum
            ?.takeIf { it > 0 }
        // Only the focused-pasuk surface narrows the kind list. Ordinary
        // chapter search keeps every kind available; the content providers
        // still read the chapter/pasuk corpus scope below (#2466).
        if (focusedPasuk != null) {
            scopedController.filters.scope.enter(SCOPED_KINDS)
        } else {
            scopedController.filters.scope.exit()
        }
        scopedController.contentScope = SearchContentScope(
            perekId = surface.displayedPerekId,
            pasukNumber = focusedPasuk,
        )
        val screenState = SearchScreenState(
            environment = environment,
            onNavigate = { result -> landResult(result) },
            onOpenPerushimDownload = {
                surface.callbacks?.onOpenPerushimDownloadPreferences()
            },
            controller = scopedController,
        )
        // The placeholder scopes to the current unit source — the focused
        // pasuk adds its Hebrew letter exactly like the focused reader header.
        environment.catalog?.perekSource(surface.displayedPerekId)?.let { source ->
            screenState.placeholder = if (focusedPasuk == null) {
                source
            } else {
                "$source ${Gematria.toLetters(focusedPasuk)}"
            }
        }
        state = screenState
        val view = ComposeView(surface.context).apply {
            setContent {
                SearchScreen(state = screenState, onCloseSearch = ::close)
            }
        }
        composeView = view
        surface.addView(
            view,
            FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            ),
        )
        screenState.open()
    }

    /** Closes the overlay — the header button, Back, surface release and result landings funnel here. */
    fun close() {
        val view = composeView ?: return
        composeView = null
        state?.dispose()
        state = null
        scopedController.filters.scope.exit()
        surface.removeView(view)
    }

    /** Back ownership — consumes exactly while open. */
    fun handleBack(): Boolean {
        if (!isOpen) {
            return false
        }
        close()
        return true
    }

    private fun landResult(result: SearchResult) {
        val target = when (result) {
            is PasukSearchResult -> ReaderLandingTarget.Pasuk(result.pasukNumber)
            is PerushSearchResult -> ReaderLandingTarget.Perush(
                pasukNumber = result.pasukNumber,
                perushId = result.perushId,
                noteText = result.noteText,
                noteIdx = result.noteIdx,
                searchPhrase = result.searchPhrase,
            )
            else -> null
        }
        val perekId = when (result) {
            is PasukSearchResult -> result.perekId
            is PerushSearchResult -> result.perekId
            else -> 0
        }
        if (target == null) {
            // Screens, perakim and dynamic-content results still navigate exactly
            // like the reference floating search; only pasuk/perush hits land inline.
            close()
            surface.callbacks?.onOpenSearchResult(result)
        } else if (perekId <= 0) {
            close()
        } else {
            // The modal focused surface would otherwise keep the carousel invisible
            // behind the landing. Returning to the chapter is the honest navigation:
            // the hit's exact perush row becomes visible inline below.
            surface.perushimChrome.focusedPasuk.close()
            if (target is ReaderLandingTarget.Perush) {
                // Reveal before measuring. The search-specific selection policy
                // evicts the selection tail at the cap rather than losing the hit.
                surface.perushimFeature.showPerushForSearch(target.perushId)
            }
            close()
            if (perekId == surface.displayedPerekId) {
                (surface.carousel.currentPage() as? PerekPageContentView)?.let { page ->
                    page.post { page.pasukLanding.scrollAfterLayout(target) }
                }
            } else {
                surface.pendingReaderLanding = target
                surface.openAt(perekId)
            }
        }
    }

    private companion object {
        /** The focused-pasuk scope — pasuk and perush kinds only. */
        private val SCOPED_KINDS = listOf(SearchKind.PASUK, SearchKind.PERUSH)
    }
}
