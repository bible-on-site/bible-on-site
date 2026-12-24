package com.tanah.daily929.dev.restoration

import com.tanah.daily929.dev.navigation.ShellRoute
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The versioned shell snapshot — validation, bounds, and atomic discard. */
class ShellStateSnapshotTest {

    /** The bare root serializes to the empty payload and restores nothing. */
    @Test
    fun `the bare root serializes to the empty payload and restores nothing`() {
        val payload = ShellStateSnapshot.serialize(listOf(ShellRoute.Home))
        assertEquals(emptyList<ShellRoute>(), ShellStateSnapshot.deserialize(payload))
    }

    /** A deep stack round-trips with reader parameters intact. */
    @Test
    fun `a deep stack round-trips with reader parameters intact`() {
        val stack = listOf(
            ShellRoute.Home,
            ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.TERMS),
            ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = 42, pasukNumber = 7),
            ShellRoute.HomeSearch,
        )
        val restored = ShellStateSnapshot.deserialize(ShellStateSnapshot.serialize(stack))
        assertEquals(
            listOf(
                ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.TERMS),
                ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = 42, pasukNumber = 7),
                ShellRoute.HomeSearch,
            ),
            restored,
        )
    }

    /** A version mismatch discards the snapshot atomically. */
    @Test
    fun `a version mismatch discards the snapshot atomically`() {
        val stack = listOf(ShellRoute.Home, ShellRoute.HomeSearch)
        val payload = ShellStateSnapshot.serialize(stack).replace("v${ShellStateSnapshot.SCHEMA_VERSION}", "v99")
        assertNull(ShellStateSnapshot.deserialize(payload))
    }

    /** Corrupt payloads discard rather than partially applying. */
    @Test
    fun `corrupt payloads discard rather than partially applying`() {
        assertNull(ShellStateSnapshot.deserialize("v1;nonexistent-route"))
        assertNull(ShellStateSnapshot.deserialize(null))
        assertNull(ShellStateSnapshot.deserialize("garbage"))
    }

    /** Out-of-range reader parameters invalidate the whole snapshot. */
    @Test
    fun `out-of-range reader parameters invalidate the whole snapshot`() {
        val payload = "v1;calendarReader,9999,,"
        assertNull("perek ids beyond 929 are semantically invalid", ShellStateSnapshot.deserialize(payload))
    }

    /** Over-deep snapshots discard at the depth bound. */
    @Test
    fun `over-deep snapshots discard at the depth bound`() {
        val entries = (1..ShellStateSnapshot.MAX_DEPTH + 1).joinToString(";") { "terms" }
        assertNull(ShellStateSnapshot.deserialize("v1;$entries"))
    }

    /** The depth bound itself still restores. */
    @Test
    fun `the depth bound itself still restores`() {
        val entries = (1..ShellStateSnapshot.MAX_DEPTH).joinToString(";") { "terms" }
        val restored = ShellStateSnapshot.deserialize("v1;$entries")
        assertEquals(ShellStateSnapshot.MAX_DEPTH, restored?.size)
    }

    /** An undelivered deep link round-trips separately from the stack. */
    @Test
    fun `an undelivered deep link round-trips separately from the stack`() {
        val target = com.tanah.daily929.dev.links.AppLink.Target(perekId = 5, pasukNumber = 3)
        val restored = ShellStateSnapshot.deserializePendingTarget(ShellStateSnapshot.serializePendingTarget(target))
        assertEquals(target, restored)
    }

    /** Malformed or contradictory pending links discard atomically. */
    @Test
    fun `malformed or contradictory pending links discard atomically`() {
        assertNull(ShellStateSnapshot.deserializePendingTarget(null))
        assertNull(ShellStateSnapshot.deserializePendingTarget("linkv1;9999,,"))
        assertNull(ShellStateSnapshot.deserializePendingTarget("linkv1;5,x,"))
        assertNull(ShellStateSnapshot.deserializePendingTarget("linkv1;5,2,3"))
    }
}
