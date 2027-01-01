package com.tanah.daily929.dev.reader.ui

import com.tanah.daily929.dev.content.SqliteDatabase
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * Reference-counted lifetime of the reader's shared SQLite connection. Surface
 * recreation must retire the pipeline immediately without closing the platform
 * database while a background query is still reading it, so retirement only
 * prevents new leases; the final in-flight lease performs the actual close.
 * The first open runs outside the lifetime lock: retirement never waits behind
 * bundled-content validation, and a connection that opens after retirement is
 * closed without starting a superseded read.
 */
internal class PerekLoadDatabaseLifetime(
    private val openDatabase: () -> SqliteDatabase,
    private val unavailableMessage: String,
) {
    private val stateLock = ReentrantLock()
    private val openFinished = stateLock.newCondition()
    private var database: SqliteDatabase? = null
    private var activeLeases = 0
    private var retired = false
    private var openFailed = false
    private var openInProgress = false

    /** Opens or joins the live connection for one read. The caller must release the returned lease. */
    fun acquire(): SqliteDatabase = claimOpenOrLease() ?: openFirstConnection()

    /** Releases one acquired lease, closing the connection when retirement was waiting on it. */
    fun release(lease: SqliteDatabase) {
        val closing = stateLock.withLock {
            check(lease === database && activeLeases > 0)
            activeLeases--
            closeIfRetiredLocked()
        }
        closing?.close()
    }

    /** Retires the lifetime. No new reads may join; the close waits for reads already using the connection. */
    fun close() {
        val closing = stateLock.withLock {
            retired = true
            closeIfRetiredLocked()
        }
        closing?.close()
    }

    /** Returns an existing lease, or null after claiming the single first-open slot outside the lock. */
    private fun claimOpenOrLease(): SqliteDatabase? {
        stateLock.lock()
        try {
            while (true) {
                check(!retired && !openFailed) { unavailableMessage }
                database?.let { current ->
                    activeLeases++
                    return current
                }
                if (!openInProgress) {
                    openInProgress = true
                    return null
                }
                openFinished.await()
            }
        } finally {
            stateLock.unlock()
        }
    }

    /** Completes the claimed first open, then either joins it or discards it when retirement won the race. */
    private fun openFirstConnection(): SqliteDatabase {
        var completed = false
        val opened = try {
            openDatabase().also { completed = true }
        } finally {
            if (!completed) {
                failOpen()
            }
        }
        val discard = stateLock.withLock {
            openInProgress = false
            openFinished.signalAll()
            if (retired) {
                true
            } else {
                database = opened
                activeLeases = 1
                false
            }
        }
        if (discard) {
            opened.close()
            throw IllegalStateException(unavailableMessage)
        }
        return opened
    }

    /** Opening is terminal on failure because the bundled-content edge already reports every unavailable state. */
    private fun failOpen() {
        stateLock.withLock {
            openInProgress = false
            openFailed = true
            openFinished.signalAll()
        }
    }

    /** Selects the idle open connection for close. The caller must hold [stateLock]. */
    private fun closeIfRetiredLocked(): SqliteDatabase? {
        if (!retired || activeLeases > 0) {
            return null
        }
        val closing = database
        database = null
        return closing
    }
}
