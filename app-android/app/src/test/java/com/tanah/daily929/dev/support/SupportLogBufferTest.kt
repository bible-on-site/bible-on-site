package com.tanah.daily929.dev.support

import kotlin.concurrent.thread
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Exercises the bounded, defensive runtime event store. */
class SupportLogBufferTest {
    /** An empty buffer gains UTC-stamped, sanitized events in insertion order. */
    @Test
    fun returnsRecentRedactedEvents() {
        val buffer = SupportLogBuffer(capacity = 2)
        assertTrue(buffer.snapshot().isEmpty())
        buffer.append("evicted", 0)
        buffer.append("secret=example", 1_000)
        buffer.append("last", 2_000)
        assertEquals(
            listOf("1970-01-01T00:00:01Z secret=[REDACTED]", "1970-01-01T00:00:02Z last"),
            buffer.snapshot(),
        )
    }

    /** Concurrent writes and snapshots preserve the size bound. */
    @Test
    fun handlesConcurrentWritersAndReaders() {
        val buffer = SupportLogBuffer(capacity = 10)
        val writers = List(4) {
            thread { repeat(30) { buffer.append("event", 0); buffer.snapshot() } }
        }
        writers.forEach(Thread::join)
        assertEquals(List(10) { "1970-01-01T00:00:00Z event" }, buffer.snapshot())
    }

    /** Rejects invalid buffer capacity. */
    @Test(expected = IllegalArgumentException::class)
    fun rejectsZeroCapacity() {
        SupportLogBuffer(capacity = 0)
    }
}
