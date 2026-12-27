package com.tanah.daily929.dev.restoration

import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.navigation.ShellRoute
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Reader launch restoration of durable intra-pasuk progression. */
class ReaderLaunchAnchorResolutionTest {
    /** A durable calendar-reader target carries its intra-pasuk progression through surface reconstruction. */
    @Test
    fun `a durable calendar reader route resolves its intra pasuk progression`() {
        val route = ShellRoute.PerekReader(
            ShellRoute.PerekReader.Kind.CALENDAR,
            perekId = 154,
            pasukNumber = 3,
            pasukAnchorFractionMilli = 733,
            pasukAnchorCopyIndex = 1,
        )

        val resolution = ReaderLaunchResolution.resolveRoute(
            route,
            ReaderLaunchResolution.Input(perekToLoadMode = 0, lastLearntPerek = null, todaysPerekId = 30),
        )

        assertEquals(154, resolution.perekId)
        assertEquals(3, resolution.pasukNumber)
        assertEquals(733, resolution.pasukAnchorFractionMilli)
        assertEquals(1, resolution.pasukAnchorCopyIndex)
        assertEquals(ReaderLaunchResolution.Source.ROUTE_TARGET, resolution.source)
    }

    /** Explicit launch sources remain whole-pasuk landings rather than inheriting stale progression. */
    @Test
    fun `explicit launch sources do not inherit route progression`() {
        val route = ShellRoute.PerekReader(
            ShellRoute.PerekReader.Kind.CALENDAR,
            perekId = 154,
            pasukNumber = 3,
            pasukAnchorFractionMilli = 733,
        )
        val resolution = ReaderLaunchResolution.resolveRoute(
            route,
            ReaderLaunchResolution.Input(
                pendingLinkTarget = AppLink.Target(perekId = 99, pasukNumber = 4),
                perekToLoadMode = 0,
                lastLearntPerek = null,
                todaysPerekId = 30,
            ),
        )

        assertEquals(ReaderLaunchResolution.Source.DEEP_LINK, resolution.source)
        assertNull(resolution.pasukAnchorFractionMilli)
        assertNull(resolution.pasukAnchorCopyIndex)
    }
}
