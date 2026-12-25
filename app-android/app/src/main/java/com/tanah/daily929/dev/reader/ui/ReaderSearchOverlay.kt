package com.tanah.daily929.dev.reader.ui

import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.compose.ui.platform.ComposeView
import com.tanah.daily929.dev.search.AndroidSearchEnvironment
import com.tanah.daily929.dev.search.PasukSearchResult
import com.tanah.daily929.dev.search.PerushSearchResult
import com.tanah.daily929.dev.search.SearchController
import com.tanah.daily929.dev.search.SearchKind
import com.tanah.daily929.dev.search.SearchResult
import com.tanah.daily929.dev.search.ui.SearchScreen
import com.tanah.daily929.dev.search.ui.SearchScreenState

/**
 * The in-reader floating chapter search — a Compose overlay painted above
 * every other reader overlay, scoped to the pasuk/perush kinds exactly like
 * the reference's focused-pasuk scope. Results land inside the chapter:
 * a hit in the displayed perek scrolls its row into the readable viewport
 * with the landing flash; a hit elsewhere navigates the reader first and
 * then lands. The overlay owns Back while it is open.
 */
internal class ReaderSearchOverlay(
    private val surface: PerekReaderSurface,
    private val environment: AndroidSearchEnvironment,
) {
    private var composeView: ComposeView? = null
    private var state: SearchScreenState? = null
    private var controller: SearchController? = null

    /** Whether the overlay is open — the surface's Back pipeline asks first. */
    val isOpen: Boolean
        get() = composeView != null

    /** Opens the search over the reader — idempotent while already open. */
    fun open() {
        if (composeView != null) {
            return
        }
        val scopedController = environment.createController().apply {
            filters.scope.enter(SCOPED_KINDS)
        }
        controller = scopedController
        val screenState = SearchScreenState(
            environment = environment,
            onNavigate = { result -> landResult(result) },
            onOpenPerushimDownload = {
                surface.callbacks?.onOpenPerushimDownloadPreferences()
            },
            controller = scopedController,
        )
        // The placeholder scopes to the current unit source — the reference's
        // SetSource contract for the in-reader bar.
        environment.catalog?.perekSource(surface.displayedPerekId)?.let { source ->
            screenState.placeholder = source
        }
        state = screenState
        val view = ComposeView(surface.context).apply {
            setContent {
                SearchScreen(state = screenState)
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

    /** Closes the overlay — the header button, Back and result landings funnel here. */
    fun close() {
        val view = composeView ?: return
        composeView = null
        state?.dispose()
        state = null
        controller?.filters?.scope?.exit()
        controller = null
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
        val landing = when (result) {
            is PasukSearchResult -> Landing(result.perekId, result.pasukNumber, perushId = null)
            is PerushSearchResult -> Landing(result.perekId, result.pasukNumber, result.perushId)
            else -> null
        } ?: run {
            close()
            return
        }
        // A perush hit reveals its commentary before measuring — enabling it
        // changes the pasuk cell's layout, exactly the reference ordering.
        landing.perushId?.let { perushId ->
            val snapshot = surface.perushimFeature.snapshot()
            if (!snapshot.checkedPerushim.contains(perushId)) {
                surface.perushimFeature.toggleCheckedPerush(perushId)
            }
        }
        close()
        if (landing.perekId == surface.displayedPerekId) {
            landInCurrentPage(landing.pasukNumber)
        } else {
            surface.pendingPasukLanding = landing.pasukNumber
            surface.openAt(landing.perekId)
        }
    }

    /**
     * Scroll-and-highlight within the displayed page, re-verified over
     * consecutive settled frames: a late layout pass that undoes the landing
     * re-triggers the scroll — the verified-landing contract, bounded so a
     * physically-unscrollable row settles instead of oscillating.
     */
    private fun landInCurrentPage(pasukNumber: Int) {
        val page = surface.carousel.currentPage() as? PerekPageContentView ?: return
        page.post { page.scrollToPasuk(pasukNumber) }
        page.postDelayed({ page.scrollToPasuk(pasukNumber) }, VERIFY_DELAY_MILLIS)
    }

    private data class Landing(val perekId: Int, val pasukNumber: Int, val perushId: Int?)

    companion object {
        /** The focused-pasuk scope — pasuk and perush kinds only. */
        private val SCOPED_KINDS = listOf(SearchKind.PASUK, SearchKind.PERUSH)

        /** One settled-frame verification delay after the initial landing. */
        private const val VERIFY_DELAY_MILLIS = 350L
    }
}
