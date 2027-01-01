package com.tanah.daily929.dev.reader.ui

import com.tanah.daily929.dev.content.SqliteDatabase

/**
 * Reference-counted lifetime of the reader's shared SQLite connection. Surface
 * recreation must retire the pipeline immediately without closing the platform
 * database while a background query is still reading it, so retirement only
 * prevents new leases; the final in-flight lease performs the actual close.
 */
internal class PerekLoadDatabaseLifetime(
    private val openDatabase: () -> SqliteDatabase,
    private val unavailableMessage: String,
) {
    private var database: SqliteDatabase? = null
    private var activeLeases = 0
    private var retired = false
    private var openFailed = false

    /** Opens or joins the live connection for one read. The caller must release the returned lease. */
    @Synchronized
    fun acquire(): SqliteDatabase {
        check(!retired && !openFailed) { unavailableMessage }
        val current = database ?: openConnection()
        database = current
        activeLeases++
        return current
    }

    /** Releases one acquired lease, closing the connection when retirement was waiting on it. */
    @Synchronized
    fun release(lease: SqliteDatabase) {
        check(lease === database && activeLeases > 0)
        activeLeases--
        closeIfRetired()
    }

    /** Retires the lifetime. No new reads may join; the close waits for reads already using the connection. */
    @Synchronized
    fun close() {
        retired = true
        closeIfRetired()
    }

    /** Opening is terminal on failure because the bundled-content edge already reports every unavailable state. */
    private fun openConnection(): SqliteDatabase = try {
        openDatabase()
    } catch (error: IllegalStateException) {
        openFailed = true
        throw error
    }

    /** Runs only while the lifetime monitor is held by [acquire], [release], or [close]. */
    private fun closeIfRetired() {
        if (!retired || activeLeases > 0) {
            return
        }
        database?.close()
        database = null
    }
}
