package com.tanah.daily929.dev.restoration

import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.shell.ReaderInteractionRestore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The versioned shell snapshot — validation, bounds, and atomic discard. */
class ShellStateSnapshotTest {
    /** The validated reader route and open navigation both restore with the companion interaction. */
    @Test
    fun `reader anchor companion selection and open picker round trip together`() {
        val reader = ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.CALENDAR, perekId = 42, pasukNumber = 7)
        val interaction = ReaderInteractionRestore(true, "רש\"י; רמב\"ן", 125, 7, listOf(3, 1))
        val navigation = ShellStateSnapshot.serialize(listOf(ShellRoute.Home, reader), indexPickerVisible = true)
        val companion = interaction.serialize()
        val restored = ShellStateSnapshot.deserialize(navigation)

        assertEquals(reader, restored?.routes?.lastOrNull())
        assertEquals(true, restored?.indexPickerVisible)
        assertEquals(interaction, restored?.restoreReaderInteraction(companion))
        assertNull(restored?.restoreReaderInteraction("readerv1;1;25;7;3,broken;query"))
        assertNull(restored?.restoreReaderInteraction(null))

        val root = ShellStateSnapshot.deserialize(ShellStateSnapshot.serialize(listOf(ShellRoute.Home)))
        assertNull(root?.restoreReaderInteraction(companion))

        val closed = ReaderInteractionRestore(false, "", 0, null, emptyList())
        assertEquals(closed, restored?.restoreReaderInteraction(closed.serialize()))
    }

    /** The bare root contributes no route entries and restores hidden transient surfaces. */
    @Test
    fun `the bare root restores no routes or transient surfaces`() {
        val payload = ShellStateSnapshot.serialize(listOf(ShellRoute.Home))
        val restored = ShellStateSnapshot.deserialize(payload)
        assertEquals(emptyList<ShellRoute>(), restored?.routes)
        assertEquals(false, restored?.indexPickerVisible)
        assertEquals(false, restored?.exitPromptVisible)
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
            restored?.routes,
        )
    }

    /** Picker and exit visibility round-trip as part of the navigation payload. */
    @Test
    fun `transient navigation visibility round-trips`() {
        val pickerPayload = ShellStateSnapshot.serialize(
            stack = listOf(ShellRoute.Home),
            indexPickerVisible = true,
        )
        assertEquals(true, ShellStateSnapshot.deserialize(pickerPayload)?.indexPickerVisible)
        assertEquals(false, ShellStateSnapshot.deserialize(pickerPayload)?.exitPromptVisible)

        val exitPayload = ShellStateSnapshot.serialize(
            stack = listOf(ShellRoute.Home),
            exitPromptVisible = true,
        )
        assertEquals(false, ShellStateSnapshot.deserialize(exitPayload)?.indexPickerVisible)
        assertEquals(true, ShellStateSnapshot.deserialize(exitPayload)?.exitPromptVisible)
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
        assertNull(ShellStateSnapshot.deserialize("v2;transient,1,0;calendarReader,42,broken,"))
        assertNull(ShellStateSnapshot.deserialize("v2;transient,0,0;nonexistent-route"))
        assertNull(ShellStateSnapshot.deserialize("v2;transient,x,0"))
        assertNull(ShellStateSnapshot.deserialize("v2;transient,1,1"))
        assertNull(ShellStateSnapshot.deserialize(null))
        assertNull(ShellStateSnapshot.deserialize("garbage"))
    }

    /** Out-of-range reader parameters invalidate the whole snapshot. */
    @Test
    fun `out-of-range reader parameters invalidate the whole snapshot`() {
        val payload = "v2;transient,0,0;calendarReader,9999,,"
        assertNull("perek ids beyond 929 are semantically invalid", ShellStateSnapshot.deserialize(payload))
    }

    /** Over-deep snapshots discard at the depth bound. */
    @Test
    fun `over-deep snapshots discard at the depth bound`() {
        val entries = (1..ShellStateSnapshot.MAX_DEPTH + 1).joinToString(";") { "terms" }
        assertNull(ShellStateSnapshot.deserialize("v2;transient,0,0;$entries"))
    }

    /** The depth bound itself still restores. */
    @Test
    fun `the depth bound itself still restores`() {
        val entries = (1..ShellStateSnapshot.MAX_DEPTH).joinToString(";") { "terms" }
        val restored = ShellStateSnapshot.deserialize("v2;transient,0,0;$entries")
        assertEquals(ShellStateSnapshot.MAX_DEPTH, restored?.routes?.size)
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
