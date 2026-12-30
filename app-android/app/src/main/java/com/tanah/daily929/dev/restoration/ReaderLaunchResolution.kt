package com.tanah.daily929.dev.restoration

import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.navigation.ShellRoute

/**
 * The reader's initial-perek resolution chain — first match wins, exactly the
 * reference order. This is the channel half of reader state restoration: the
 * resolution consumes navigation parameters, search landings, pending deep
 * links, durable reader-route targets, and finally the reading-position
 * preference, while the reader surface itself arrives in the reader slice.
 */
object ReaderLaunchResolution {

    /** The resolved reader launch target. */
    data class Resolution(
        /** The perek to open. */
        val perekId: Int,
        /** Pasuk scroll anchor when the winning source carries one. */
        val pasukNumber: Int?,
        /** Article target when the winning deep link carries one. */
        val articleId: Int?,
        /** Which precedence tier produced the resolution — diagnostics and tests pin the chain. */
        val source: Source,
        val segmentStart: Int? = null,
        val segmentEnd: Int? = null,
        /** Live intra-pasuk restoration progression carried only by a durable route target. */
        val pasukAnchorFractionMilli: Int? = null,
        /** Zero-based שניים מקרא copy owning the restored progression, when one was measured. */
        val pasukAnchorCopyIndex: Int? = null,
    ) {
        internal val segmentRange: IntRange?
            get() {
                val start = segmentStart ?: return null
                val end = segmentEnd ?: return null
                return (start..end).takeIf { start >= 0 && !it.isEmpty() }
            }
    }

    /** The precedence tiers of the resolution chain. */
    enum class Source {
        /** An explicit navigation parameter (`?perekId=` — calendar day taps and tile navigation). */
        NAVIGATION_PARAMETER,

        /** A search-result landing carried by the searchReader route. */
        SEARCH_LANDING,

        /** A cold-start deep link consumed from the pending-target channel. */
        DEEP_LINK,

        /** The durable target already carried by the visible reader route. */
        ROUTE_TARGET,

        /** The reading-position preference: today's perek or last learnt. */
        PREFERENCE,
    }

    /** Inputs the chain resolves over — assembled fresh at every reader open. */
    data class Input(
        /** Explicit navigation parameter perek, when navigation carried one. */
        val navigationPerekId: Int? = null,
        /** Search-landing perek, when the searchReader route carried one. */
        val searchLandingPerekId: Int? = null,
        /** Pasuk anchor of the search landing. */
        val searchLandingPasuk: Int? = null,
        /** The consumed pending deep-link target, when one was stored. */
        val pendingLinkTarget: AppLink.Target? = null,
        /** The durable reader target already carried by a pushed, retargeted, or live-updated reader route. */
        val routedReaderTarget: AppLink.Target? = null,
        /** The `perekToLoad` preference: 0=today's, 1=last learnt. */
        val perekToLoadMode: Int,
        /** The stored last-learnt perek, null when absent. */
        val lastLearntPerek: Int?,
        /** Today's scheduled perek from the catalog/schedule resolution. */
        val todaysPerekId: Int,
    )

    /**
     * Resolves which perek opens first. Preference resolution falls back to
     * today's perek when last-learnt mode carries no valid stored perek —
     * the same fallback the reference featured card applies.
     */
    fun resolve(input: Input): Resolution =
        navigationResolution(input)
            ?: searchLandingResolution(input)
            ?: deepLinkResolution(input)
            ?: routedTargetResolution(input)
            ?: preferenceResolution(input)

    internal fun resolveRoute(route: ShellRoute.PerekReader, input: Input): Resolution {
        val routedTarget = routedReaderTarget(route)
        val isSearch = route.kind == ShellRoute.PerekReader.Kind.SEARCH
        val resolution = resolve(
            input.copy(
                navigationPerekId = if (!isSearch && routedTarget == null) route.perekId else null,
                searchLandingPerekId = if (isSearch) route.perekId else null,
                searchLandingPasuk = if (isSearch) route.pasukNumber else null,
                routedReaderTarget = routedTarget,
            ),
        )
        val carriesRouteAnchor = resolution.source == Source.ROUTE_TARGET || resolution.source == Source.SEARCH_LANDING
        val anchored = if (carriesRouteAnchor) {
            resolution.copy(
                pasukAnchorFractionMilli = route.pasukAnchorFractionMilli,
                pasukAnchorCopyIndex = route.pasukAnchorCopyIndex,
            )
        } else {
            resolution
        }
        return if (anchored.source == Source.SEARCH_LANDING && anchored.pasukNumber != null) {
            anchored.copy(segmentStart = route.segmentStart, segmentEnd = route.segmentEnd)
        } else {
            anchored
        }
    }

    /**
     * Reconstructs the durable target carried by a calendar-reader route.
     * Plain calendar navigation carries no pasuk/article payload and stays in
     * the navigation-parameter tier; a payload comes from link delivery or the
     * user's live reading anchor and must survive surface construction.
     */
    private fun routedReaderTarget(route: ShellRoute.PerekReader): AppLink.Target? {
        val linkPayloadPresent = route.pasukNumber != null || route.articleId != null
        val perekId = route.perekId
        return if (route.kind == ShellRoute.PerekReader.Kind.CALENDAR && linkPayloadPresent && perekId != null) {
            AppLink.Target(
                perekId = perekId,
                articleId = route.articleId,
                pasukNumber = route.pasukNumber,
            )
        } else {
            null
        }
    }

    private fun navigationResolution(input: Input): Resolution? = input.navigationPerekId?.let {
        Resolution(it, null, null, Source.NAVIGATION_PARAMETER)
    }

    private fun searchLandingResolution(input: Input): Resolution? = input.searchLandingPerekId?.let {
        Resolution(it, input.searchLandingPasuk, null, Source.SEARCH_LANDING)
    }

    private fun deepLinkResolution(input: Input): Resolution? {
        val target = input.pendingLinkTarget ?: return null
        return Resolution(target.perekId, target.pasukNumber, target.articleId, Source.DEEP_LINK)
    }

    private fun routedTargetResolution(input: Input): Resolution? {
        val target = input.routedReaderTarget ?: return null
        return Resolution(target.perekId, target.pasukNumber, target.articleId, Source.ROUTE_TARGET)
    }

    private fun preferenceResolution(input: Input): Resolution {
        val storedLastLearnt = input.lastLearntPerek?.takeIf { it in MIN_PEREK_ID..MAX_PEREK_ID }
        val preferencePerek = if (input.perekToLoadMode == PEREK_TO_LOAD_LAST_LEARNT && storedLastLearnt != null) {
            storedLastLearnt
        } else {
            input.todaysPerekId
        }
        return Resolution(preferencePerek, null, null, Source.PREFERENCE)
    }

    private const val PEREK_TO_LOAD_LAST_LEARNT = 1
    private const val MIN_PEREK_ID = 1
    private const val MAX_PEREK_ID = 929
}
