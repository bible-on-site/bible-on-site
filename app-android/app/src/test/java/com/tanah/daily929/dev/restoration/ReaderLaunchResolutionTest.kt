package com.tanah.daily929.dev.restoration

import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.navigation.ShellNavigationModel
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.reader.model.PasukViewportAnchor
import org.junit.Assert.assertEquals
import org.junit.Test

/** The reader initial-perek resolution chain — first match wins in reference order. */
class ReaderLaunchResolutionTest {

    /** The navigation parameter outranks everything. */
    @Test
    fun `the navigation parameter outranks everything`() {
        val resolution = ReaderLaunchResolution.resolve(
            ReaderLaunchResolution.Input(
                navigationPerekId = 10,
                pendingLinkTarget = AppLink.Target(perekId = 20),
                perekToLoadMode = 0,
                lastLearntPerek = null,
                todaysPerekId = 30,
            ),
        )
        assertEquals(10, resolution.perekId)
        assertEquals(ReaderLaunchResolution.Source.NAVIGATION_PARAMETER, resolution.source)
    }

    /** The search landing carries its pasuk anchor. */
    @Test
    fun `the search landing carries its pasuk anchor`() {
        val resolution = ReaderLaunchResolution.resolve(
            ReaderLaunchResolution.Input(
                searchLandingPerekId = 42,
                searchLandingPasuk = 7,
                perekToLoadMode = 0,
                lastLearntPerek = null,
                todaysPerekId = 30,
            ),
        )
        assertEquals(42, resolution.perekId)
        assertEquals(7, resolution.pasukNumber)
        assertEquals(ReaderLaunchResolution.Source.SEARCH_LANDING, resolution.source)
    }

    /** Going back from rail preferences restores the live search-reader anchor. */
    @Test
    fun `returning to a search reader resolves the live pasuk anchor`() {
        val navigation = ShellNavigationModel()
        navigation.push(ShellRoute.HomeSearch)
        navigation.push(ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, perekId = 42))
        navigation.updateCurrentReaderTarget(
            perekId = 42,
            pasukAnchor = PasukViewportAnchor(7, 388, 1),
            articleId = null,
        )
        navigation.navigateRailDestination(ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PREFERENCES))
        navigation.pop()

        val resolution = ReaderLaunchResolution.resolveRoute(
            navigation.currentRoute() as ShellRoute.PerekReader,
            ReaderLaunchResolution.Input(perekToLoadMode = 0, lastLearntPerek = null, todaysPerekId = 30),
        )

        assertEquals(42, resolution.perekId)
        assertEquals(7, resolution.pasukNumber)
        assertEquals(388, resolution.pasukAnchorFractionMilli)
        assertEquals(1, resolution.pasukAnchorCopyIndex)
        assertEquals(ReaderLaunchResolution.Source.SEARCH_LANDING, resolution.source)
    }

    /** A cold-start deep link resolves with article and anchor. */
    @Test
    fun `a cold-start deep link resolves with article and anchor`() {
        val resolution = ReaderLaunchResolution.resolve(
            ReaderLaunchResolution.Input(
                pendingLinkTarget = AppLink.Target(perekId = 99, articleId = 5),
                perekToLoadMode = 0,
                lastLearntPerek = null,
                todaysPerekId = 30,
            ),
        )
        assertEquals(99, resolution.perekId)
        assertEquals(5, resolution.articleId)
        assertEquals(ReaderLaunchResolution.Source.DEEP_LINK, resolution.source)
    }

    /** A durable reader-route target keeps its pasuk anchor after surface reconstruction. */
    @Test
    fun `a durable reader-route target keeps its pasuk anchor`() {
        val resolution = ReaderLaunchResolution.resolve(
            ReaderLaunchResolution.Input(
                routedReaderTarget = AppLink.Target(perekId = 154, pasukNumber = 3),
                perekToLoadMode = 0,
                lastLearntPerek = null,
                todaysPerekId = 30,
            ),
        )
        assertEquals(154, resolution.perekId)
        assertEquals(3, resolution.pasukNumber)
        assertEquals(ReaderLaunchResolution.Source.ROUTE_TARGET, resolution.source)
    }

    /** A still-undelivered deep link outranks the reader route's older durable target. */
    @Test
    fun `an undelivered deep link outranks a durable reader-route target`() {
        val resolution = ReaderLaunchResolution.resolve(
            ReaderLaunchResolution.Input(
                pendingLinkTarget = AppLink.Target(perekId = 99, pasukNumber = 4),
                routedReaderTarget = AppLink.Target(perekId = 154, pasukNumber = 3),
                perekToLoadMode = 0,
                lastLearntPerek = null,
                todaysPerekId = 30,
            ),
        )
        assertEquals(99, resolution.perekId)
        assertEquals(4, resolution.pasukNumber)
        assertEquals(ReaderLaunchResolution.Source.DEEP_LINK, resolution.source)
    }

    /** Last-learnt mode resolves the stored perek when valid. */
    @Test
    fun `last-learnt mode resolves the stored perek when valid`() {
        val resolution = ReaderLaunchResolution.resolve(
            ReaderLaunchResolution.Input(perekToLoadMode = 1, lastLearntPerek = 55, todaysPerekId = 30),
        )
        assertEquals(55, resolution.perekId)
        assertEquals(ReaderLaunchResolution.Source.PREFERENCE, resolution.source)
    }

    /** Last-learnt mode falls back to today when the stored perek is absent. */
    @Test
    fun `last-learnt mode falls back to today when the stored perek is absent`() {
        val resolution = ReaderLaunchResolution.resolve(
            ReaderLaunchResolution.Input(perekToLoadMode = 1, lastLearntPerek = null, todaysPerekId = 30),
        )
        assertEquals(30, resolution.perekId)
    }

    /** Last-learnt mode falls back to today when the stored perek is out of range. */
    @Test
    fun `last-learnt mode falls back to today when the stored perek is out of range`() {
        val resolution = ReaderLaunchResolution.resolve(
            ReaderLaunchResolution.Input(perekToLoadMode = 1, lastLearntPerek = 9999, todaysPerekId = 30),
        )
        assertEquals("out-of-range stored state can never produce invalid navigation", 30, resolution.perekId)
    }

    /** Today mode resolves today's perek even with a stored last learnt. */
    @Test
    fun `today mode resolves today's perek even with a stored last learnt`() {
        val resolution = ReaderLaunchResolution.resolve(
            ReaderLaunchResolution.Input(perekToLoadMode = 0, lastLearntPerek = 55, todaysPerekId = 30),
        )
        assertEquals(30, resolution.perekId)
    }
}
