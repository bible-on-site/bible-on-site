package com.tanah.daily929.dev.debugshell

import com.tanah.daily929.dev.content.withTemporaryDirectory
import java.io.IOException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val CORRUPTED_JSON_PREFIX = "corrupted:"
private const val IO_FAILURE_MESSAGE = "fixture storage write failure"

/** Host coverage for the debug shell's storage round-trip interaction layer. */
class StorageRoundTripProbeTest {
    /** Verifies both native storage adapters round-trip and the migration consumes the file payload. */
    @Test
    fun storageRoundTripProbePassesWithExactAdapterAndMigrationShapes() = withTemporaryDirectory { directory ->
        val preferences = MemoryDebugShellPreferenceStorage()
        val probe = StorageRoundTripProbe(
            preferenceStorage = preferences,
            namesFileStorage = AppFileDebugShellTextFileStorage(directory),
        )

        val result = probe.run()

        assertEquals(DebugShellProbeStatus.SUCCESS, result.status)
        assertNull(preferences.readRoundTripValue())
        assertTrue(directory.walkTopDown().none { file -> file.isFile })
    }

    /** Verifies a file adapter mismatch produces a failed result rather than a crash or false pass. */
    @Test
    fun storageRoundTripProbeReportsCorruptedFileRoundTrip() = withTemporaryDirectory { directory ->
        val probe = StorageRoundTripProbe(
            preferenceStorage = MemoryDebugShellPreferenceStorage(),
            namesFileStorage = CorruptingTextFileStorage(AppFileDebugShellTextFileStorage(directory)),
        )

        val result = probe.run()

        assertEquals(DebugShellProbeStatus.FAILURE, result.status)
        assertEquals("storage round-trip shape mismatch", result.summary)
    }

    /** Verifies adapter I/O failures are converted into the shell failure status. */
    @Test
    fun storageRoundTripProbeReportsAdapterIoFailure() {
        val probe = StorageRoundTripProbe(
            preferenceStorage = MemoryDebugShellPreferenceStorage(),
            namesFileStorage = ThrowingTextFileStorage,
        )

        val result = probe.run()

        assertEquals(DebugShellProbeStatus.FAILURE, result.status)
        assertEquals("storage round-trip I/O failure", result.summary)
    }

    private class CorruptingTextFileStorage(
        private val delegate: DebugShellTextFileStorage,
    ) : DebugShellTextFileStorage {
        override fun writeText(content: String) = delegate.writeText(content)

        override fun readText(): String = CORRUPTED_JSON_PREFIX + delegate.readText()

        override fun delete() = delegate.delete()
    }

    private object ThrowingTextFileStorage : DebugShellTextFileStorage {
        override fun writeText(content: String) {
            throw IOException(IO_FAILURE_MESSAGE)
        }

        override fun readText(): String = throw IOException(IO_FAILURE_MESSAGE)

        override fun delete() = Unit
    }
}
