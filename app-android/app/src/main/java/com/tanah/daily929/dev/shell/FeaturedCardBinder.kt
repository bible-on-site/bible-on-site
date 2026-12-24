package com.tanah.daily929.dev.shell

import android.os.Handler
import android.content.Context
import com.tanah.daily929.dev.calendar.LearningDateResolver
import com.tanah.daily929.dev.catalog.CatalogPerek
import com.tanah.daily929.dev.catalog.HomePerekResolution
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.catalog.PerekSchedule
import com.tanah.daily929.dev.shell.home.FeaturedCardView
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
    /** Resolves and binds the featured card onto the live home screen. */
    fun bind() {
        val screen = state.homeScreen ?: return
        val resolution = resolveFeatured()
        val catalog = state.catalog
        val perek = resolution?.perek
        val isLastLearnt = resolution?.isLastLearnt == true
        if (perek == null || catalog == null) {
            screen.showFeaturedError()
        } else {
            screen.showFeaturedResolved(buildResolvedModel(catalog, perek, isLastLearnt))
        }
    }

    private fun buildResolvedModel(
        catalog: PerekCatalog,
        perek: CatalogPerek,
        isLastLearnt: Boolean,
    ): FeaturedCardView.ResolvedModel {
        val todayMode = !isLastLearnt
        val copy = FeaturedCardView.Copy(
            heading = if (todayMode) ShellCopy.FEATURED_HEADING_TODAY else ShellCopy.FEATURED_HEADING_LAST_LEARNT,
            caption = if (todayMode) ShellCopy.FEATURED_CAPTION_TODAY else null,
            actionCopy = if (todayMode) ShellCopy.FEATURED_ACTION_TODAY else ShellCopy.FEATURED_ACTION_LAST_LEARNT,
            articleLabel = if (todayMode) ShellCopy.FEATURED_ARTICLES_TODAY else ShellCopy.FEATURED_ARTICLES_PLAIN,
            todayMode = todayMode,
        )
        return FeaturedCardView.ResolvedModel(
            copy = copy,
            source = catalog.perekSource(perek.perekId).orEmpty(),
            title = perek.header,
            verseCountLabel = "${perek.pasukCount} ${ShellCopy.FEATURED_PESUKIM}",
            articleCountLabel = state.starterSnapshot?.articleCount(perek.perekId)?.let { count ->
                "$count ${copy.articleLabel}"
            },
            actionLabel = copy.actionCopy + " ←",
        )
    }

    /** Opens the reader at the featured perek — resolution reruns fresh at tap time. */
    fun openFeatured() {
        val perekId = resolveFeatured()?.perek?.perekId ?: return
        openReader(perekId)
    }

    /** The retry edge: re-run the catalog adoption read and rebind — never a dead card. */
    fun retry() {
        state.homeScreen?.showFeaturedLoading()
        background.execute {
            val payload = ShellStartupBinder.catalogRead(context).blockingRead()
            handler.post {
                catalogOrSchedule(payload.catalog, payload.schedule)
                bind()
            }
        }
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
