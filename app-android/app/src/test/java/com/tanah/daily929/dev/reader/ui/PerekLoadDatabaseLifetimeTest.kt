package com.tanah.daily929.dev.reader.ui

import com.tanah.daily929.dev.content.SqliteDatabase
import com.tanah.daily929.dev.content.SqliteRow
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** The deferred-close lifetime contract of the reader's shared SQLite connection. */
class PerekLoadDatabaseLifetimeTest {

    /** Recreation must not close the connection out from under a query already using it. */
    @Test
    fun `close during an active read defers closing until the read releases`() {
        val database = FakeSqliteDatabase()
        val lifetime = PerekLoadDatabaseLifetime({ database }, DB_UNAVAILABLE)

        val lease = lifetime.acquire()
        lifetime.close()

        assertFalse(database.closed)
        lifetime.release(lease)
        assertTrue(database.closed)
    }

    /** Once recreation retires the pipeline, late work cannot reopen or join the old connection. */
    @Test
    fun `a retired lifetime rejects new reads and closes an idle connection immediately`() {
        val database = FakeSqliteDatabase()
        val lifetime = PerekLoadDatabaseLifetime({ database }, DB_UNAVAILABLE)
        val first = lifetime.acquire()
        lifetime.release(first)

        lifetime.close()

        assertTrue(database.closed)
        assertDatabaseUnavailable(lifetime)
    }

    /** Parallel pesukim/metrics reads share one connection and only the final release closes it. */
    @Test
    fun `overlapping reads share one open and only the final release closes after retirement`() {
        val database = FakeSqliteDatabase()
        var opens = 0
        val lifetime = PerekLoadDatabaseLifetime({
            opens++
            database
        }, DB_UNAVAILABLE)

        val first = lifetime.acquire()
        val second = lifetime.acquire()
        lifetime.close()
        lifetime.release(first)

        assertSame(first, second)
        assertEquals(1, opens)
        assertFalse(database.closed)

        lifetime.release(second)

        assertTrue(database.closed)
    }

    /** Recreation must not wait behind bundled-content validation that is still opening the first connection. */
    @Test
    fun `close during a slow first open retires immediately and discards the late connection`() {
        val database = FakeSqliteDatabase()
        val openStarted = CountDownLatch(1)
        val finishOpen = CountDownLatch(1)
        val lifetime = PerekLoadDatabaseLifetime({
            openStarted.countDown()
            check(finishOpen.await(AWAIT_TIMEOUT_SECONDS, TimeUnit.SECONDS)) { "test open was not released" }
            database
        }, DB_UNAVAILABLE)
        val executor = Executors.newFixedThreadPool(2)
        try {
            val acquire = executor.submit<String> {
                try {
                    lifetime.acquire()
                    "acquired"
                } catch (error: IllegalStateException) {
                    error.message
                }
            }
            assertTrue(
                "the first database open did not start",
                openStarted.await(AWAIT_TIMEOUT_SECONDS, TimeUnit.SECONDS),
            )

            val close = executor.submit { lifetime.close() }
            close.get(AWAIT_TIMEOUT_SECONDS, TimeUnit.SECONDS)
            finishOpen.countDown()

            assertEquals(DB_UNAVAILABLE, acquire.get(AWAIT_TIMEOUT_SECONDS, TimeUnit.SECONDS))
            assertTrue(database.closed)
        } finally {
            finishOpen.countDown()
            executor.shutdownNow()
        }
    }

    /** A failed bundled-database open does not repeatedly recopy and reprobe the same broken payload. */
    @Test
    fun `an open failure is terminal for the surface lifetime`() {
        var opens = 0
        val lifetime = PerekLoadDatabaseLifetime({
            opens++
            throw IllegalStateException(DB_UNAVAILABLE)
        }, DB_UNAVAILABLE)

        assertDatabaseUnavailable(lifetime)
        assertDatabaseUnavailable(lifetime)

        assertEquals(1, opens)
    }

    private fun assertDatabaseUnavailable(lifetime: PerekLoadDatabaseLifetime) {
        try {
            lifetime.acquire()
            fail("retired database lifetime accepted a new read")
        } catch (error: IllegalStateException) {
            assertEquals(DB_UNAVAILABLE, error.message)
        }
    }

    private class FakeSqliteDatabase : SqliteDatabase {
        var closed = false

        override fun <T> query(
            sql: String,
            arguments: List<String?>,
            mapper: (SqliteRow) -> T,
        ): List<T> = emptyList()

        override fun close() {
            closed = true
        }
    }

    private companion object {
        const val DB_UNAVAILABLE = "מסד הנתונים אינו זמין"
        const val AWAIT_TIMEOUT_SECONDS = 5L
    }
}
