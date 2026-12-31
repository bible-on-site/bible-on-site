package com.tanah.daily929.dev.shell

import android.os.Handler
import android.content.Context
import com.tanah.daily929.dev.calendar.LearningDateResolver
import com.tanah.daily929.dev.catalog.CatalogPerek
import com.tanah.daily929.dev.catalog.HomePerekResolution
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.catalog.PerekSchedule
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.shell.home.FeaturedCardCopy
import com.tanah.daily929.dev.shell.home.FeaturedCardResolvedModel
import com.tanah.daily929.dev.shell.home.FeaturedCardUiState
import java.util.TimeZone
import java.util.concurrent.ExecutorService

/**
 * Featured-card binding logic of the home screen — resolution, copy assembly,
 * tap-to-open, and the retry edge. The card is disabled until its content
 * resolves, shows the error-plus-retry state on failure, and refreshes its
 * mode-dependent copy from live preference reads exactly as the specification
 * pins.
 */
internal class FeaturedCardBinder(
    private val context: Context,
    private val state: ShellState,
    private val handler: Handler,
    private val background: ExecutorService,
    private val openReader: (Int) -> Unit,
) {
    private var boundFeaturedPerekId: Int? = null
    private var learningDateRefreshScheduled = false
    private var closed = false
    private val learningDateRefresh = Runnable {
        learningDateRefreshScheduled = false
        if (!closed && state.navigationModel.currentRoute() is ShellRoute.Home) {
            bind()
        }
    }

    /** Resolves and binds the featured card onto the live home screen. */
    fun bind() {
        learningDateRefreshScheduled = false
        handler.removeCallbacks(learningDateRefresh)
        bindResolution(resolveFeatured())
    }

    private fun bindResolution(resolution: HomePerekResolution?) {
        val catalog = state.catalog
        val perek = resolution?.perek
        val isLastLearnt = resolution?.isLastLearnt == true
        if (perek == null || catalog == null) {
            boundFeaturedPerekId = null
            state.featuredCard = FeaturedCardUiState.Error
        } else {
            boundFeaturedPerekId = perek.perekId
            state.featuredCard = FeaturedCardUiState.Resolved(buildResolvedModel(catalog, perek, isLastLearnt))
            scheduleLearningDateRefresh()
        }
    }

    private fun buildResolvedModel(
        catalog: PerekCatalog,
        perek: CatalogPerek,
        isLastLearnt: Boolean,
    ): FeaturedCardResolvedModel {
        val todayMode = !isLastLearnt
        val copy = FeaturedCardCopy(
            heading = if (todayMode) ShellCopy.FEATURED_HEADING_TODAY else ShellCopy.FEATURED_HEADING_LAST_LEARNT,
            caption = if (todayMode) ShellCopy.FEATURED_CAPTION_TODAY else null,
            actionCopy = if (todayMode) ShellCopy.FEATURED_ACTION_TODAY else ShellCopy.FEATURED_ACTION_LAST_LEARNT,
            articleLabel = if (todayMode) ShellCopy.FEATURED_ARTICLES_TODAY else ShellCopy.FEATURED_ARTICLES_PLAIN,
            todayMode = todayMode,
        )
        return FeaturedCardResolvedModel(
            perekId = perek.perekId,
            copy = copy,
            source = catalog.perekSource(perek.perekId).orEmpty(),
            perekNumber = perek.perekNumber,
            title = perek.header,
            verseCountLabel = "${perek.pasukCount} ${ShellCopy.FEATURED_PESUKIM}",
            articleCountLabel = state.starterSnapshot?.articleCount(perek.perekId)?.let { count ->
                "$count ${copy.articleLabel}"
            },
            actionLabel = copy.actionCopy + " ←",
        )
    }

    /** Opens the reader at the featured perek — the rendered card and tap share one resolution. */
    fun openFeatured() {
        val resolution = resolveFeatured()
        val perek = resolution?.perek ?: return
        if (perek.perekId != boundFeaturedPerekId) {
            bindResolution(resolution)
        }
        openReader(perek.perekId)
    }

    /** The retry edge: re-run the catalog adoption read and rebind — never a dead card. */
    @Suppress("TooGenericExceptionCaught")
    fun retry() {
        state.featuredCard = FeaturedCardUiState.Loading
        background.execute {
            val payload = try {
                ShellStartupBinder.catalogRead(context).blockingRead()
            } catch (_: Exception) {
                // Startup deliberately degrades every local-read failure; the retry
                // edge owns the same contract so a repeated read failure re-enters
                // the retryable error state instead of crashing the process.
                null
            }
            handler.post {
                if (!closed) {
                    if (payload == null) {
                        state.catalog = null
                        state.schedule = null
                    } else {
                        catalogOrSchedule(payload.catalog, payload.schedule)
                    }
                    bind()
                }
            }
        }
    }

    /** Releases the dated refresh callback before the activity edge tears down. */
    fun close() {
        closed = true
        learningDateRefreshScheduled = false
        handler.removeCallbacks(learningDateRefresh)
    }

    private fun scheduleLearningDateRefresh() {
        if (closed || learningDateRefreshScheduled) {
            return
        }
        val timezone = TimeZone.getTimeZone(LearningDateResolver.JERUSALEM_TIMEZONE_ID)
        val nowUtc = System.currentTimeMillis()
        val nextUtc = LearningDateResolver.nextLearningDateChangeUtcMillis(nowUtc) { utcMillis ->
            timezone.getOffset(utcMillis).toLong()
        }
        learningDateRefreshScheduled = true
        handler.postDelayed(learningDateRefresh, (nextUtc - nowUtc).coerceAtLeast(1L))
    }

    private fun catalogOrSchedule(newCatalog: PerekCatalog?, newSchedule: PerekSchedule?) {
        if (newCatalog != null) {
            state.catalog = newCatalog
        }
        if (newSchedule != null) {
            state.schedule = newSchedule
        }
    }

    /** Shared featured resolution — today's perek derives fresh from the Jerusalem clock. */
    private fun resolveFeatured(): HomePerekResolution? {
        val catalog = state.catalog
        val schedule = state.schedule
        val prefs = state.preferences
        if (catalog == null || schedule == null || prefs == null) {
            return null
        }
        val timezone = TimeZone.getTimeZone(LearningDateResolver.JERUSALEM_TIMEZONE_ID)
        val nowUtc = System.currentTimeMillis()
        val hebrewDate = LearningDateResolver.learningHebrewDate(nowUtc) { utcMillis ->
            timezone.getOffset(utcMillis).toLong()
        }
        return catalog.homePerekResolution(
            perekToLoadMode = prefs.perekToLoad,
            lastLearntPerek = prefs.lastLearntPerek,
            todaysPerekId = schedule.todaysPerekId(hebrewDate.toDateNumber()),
        )
    }

}
