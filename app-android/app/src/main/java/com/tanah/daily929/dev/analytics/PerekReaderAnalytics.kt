package com.tanah.daily929.dev.analytics

/**
 * על הפרק logical-screen reporter. Reports settle on a later main-loop turn so
 * launch restoration chooses whether scripture or the articles panel is visible,
 * and an atomic retarget cannot spend events on synchronous transitional states.
 */
internal class PerekReaderAnalytics(
    private val post: (() -> Unit) -> Unit,
    private val perekSource: (Int) -> String?,
    private val emit: (AnalyticsScreen) -> Unit = AndroidAnalytics::report,
) {
    private val visit = AnalyticsVisit<Triple<Int, Boolean, Boolean>>(emit)
    private var generation = 0L
    private var reportPending = false
    private var perekId = 0
    private var showingArticles = false
    private var showingArticleDetail = false

    /** Starts the visit and schedules the single initial visible-surface report. */
    fun begin() {
        generation = visit.begin()
        scheduleReport()
    }

    /** Ends the visit; any pending callback becomes stale. */
    fun end() {
        reportPending = false
        visit.end()
    }

    /** Records a newly displayed perek, reporting after same-turn restoration/retargeting settles. */
    fun onPerekDisplayed(id: Int) {
        if (id <= 0 || id == perekId) {
            return
        }
        perekId = id
        scheduleReport()
    }

    /** Records whether the articles panel covers scripture, reporting visible transitions. */
    fun onArticlesVisibilityChanged(open: Boolean) {
        if (open == showingArticles) {
            return
        }
        showingArticles = open
        scheduleReport()
    }

    /**
     * Records whether a reader-hosted article detail owns the panel. Detail screens self-report
     * after metadata resolution, so the reader consumes that state without emitting a list row.
     */
    fun onArticleDetailVisibilityChanged(open: Boolean) {
        if (open == showingArticleDetail) {
            return
        }
        showingArticleDetail = open
        scheduleReport()
    }

    /** Coalesces synchronous state writes into the final visible state the user can actually settle on. */
    private fun scheduleReport() {
        if (reportPending) {
            return
        }
        reportPending = true
        val startedGeneration = generation
        post {
            reportPending = false
            if (visit.isCurrent(startedGeneration)) {
                reportCurrent()
            }
        }
    }

    private fun reportCurrent() {
        val activePerekId = perekId
        if (activePerekId <= 0) {
            return
        }
        val articlesVisible = showingArticles
        val detailVisible = articlesVisible && showingArticleDetail
        val key = Triple(activePerekId, articlesVisible, detailVisible)
        if (detailVisible) {
            visit.consumeVisibleState(key)
            return
        }
        visit.report(key) {
            if (articlesVisible) {
                AnalyticsScreens.forArticlesList(
                    screenType = "ReaderArticles",
                    scope = ArticlesListScope.PEREK,
                    scopeId = activePerekId,
                    scopeLabel = perekSource(activePerekId),
                )
            } else {
                AnalyticsScreens.forPerek(activePerekId, perekSource(activePerekId))
            }
        }
    }
}
