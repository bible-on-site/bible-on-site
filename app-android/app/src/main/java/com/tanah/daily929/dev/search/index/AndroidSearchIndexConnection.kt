package com.tanah.daily929.dev.search.index

import androidx.sqlite.SQLiteConnection
import androidx.sqlite.SQLiteException
import androidx.sqlite.SQLiteStatement
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import androidx.sqlite.driver.bundled.SQLITE_OPEN_CREATE
import androidx.sqlite.driver.bundled.SQLITE_OPEN_READONLY
import androidx.sqlite.driver.bundled.SQLITE_OPEN_READWRITE
import java.io.File

/**
 * Bundled-SQLite implementation of the search-index SQL edge — the device
 * half of the engine seam. Framework SQLite omits FTS5 even on current Google
 * system images (the fts5 module is absent from /system/lib64/libsqlite.so),
 * so the edge binds the androidx bundled distribution, which compiles FTS5
 * including the fts5vocab shadow exactly like the reference's bundled
 * SQLitePCLRaw runtime. Bind indices are one-based like JDBC, so the host
 * harness mirrors the binding behavior exactly.
 */
internal class AndroidSearchIndexConnection private constructor(
    override val path: String,
    private val connection: SQLiteConnection,
) : SearchIndexConnection {
    override fun execute(sql: String, arguments: List<Any?>) {
        try {
            connection.prepare(sql).use { statement ->
                statement.bindArguments(arguments)
                // Row-returning writes exist — `PRAGMA journal_mode` answers
                // the applied mode as a row even when it writes — so every
                // execution drains the statement instead of assuming no rows.
                while (statement.step()) {
                    // Drain.
                }
            }
        } catch (ex: SQLiteException) {
            throw SearchIndexStorageException("Android SQLite execute failed: $sql", ex)
        }
    }

    override fun queryRows(sql: String, arguments: List<Any?>): List<Map<String, Any?>> {
        try {
            connection.prepare(sql).use { statement ->
                statement.bindArguments(arguments)
                val labels = (0 until statement.getColumnCount()).map { index ->
                    statement.getColumnName(index)
                }
                val rows = mutableListOf<Map<String, Any?>>()
                while (statement.step()) {
                    val row = mutableMapOf<String, Any?>()
                    for (index in labels.indices) {
                        row[labels[index]] = statement.readValue(index)
                    }
                    rows += row
                }
                return rows
            }
        } catch (ex: SQLiteException) {
            throw SearchIndexStorageException("Android SQLite query failed: $sql", ex)
        }
    }

    override fun scalarText(sql: String, arguments: List<Any?>): String? {
        val rows = queryRows(sql, arguments)
        val first = rows.firstOrNull() ?: return null
        return first.values.firstOrNull()?.toString()
    }

    override fun runInTransaction(block: () -> Unit) {
        execute("BEGIN")
        runCatching(block).fold(
            onSuccess = { execute("COMMIT") },
            onFailure = { failure ->
                try {
                    execute("ROLLBACK")
                } catch (rollbackFailure: SearchIndexStorageException) {
                    failure.addSuppressed(rollbackFailure)
                }
                throw failure
            },
        )
    }

    override fun close() {
        try {
            connection.close()
        } catch (_: RuntimeException) {
            // Close must not throw — the engine treats it as best effort.
        }
    }

    /** Opens working/content databases read-write — the working index edge. */
    object Factory : SearchIndexConnectionFactory {
        override fun open(path: String): SearchIndexConnection = try {
            File(path).parentFile?.mkdirs()
            AndroidSearchIndexConnection(
                path,
                driver.open(path, SQLITE_OPEN_READWRITE or SQLITE_OPEN_CREATE),
            )
        } catch (ex: SQLiteException) {
            throw SearchIndexStorageException("Could not open Android SQLite database $path", ex)
        }
    }

    /** Opens content databases read-only — the bundled scripture and notes pack edge. */
    object ReadOnlyFactory : SearchIndexConnectionFactory {
        override fun open(path: String): SearchIndexConnection = try {
            AndroidSearchIndexConnection(path, driver.open(path, SQLITE_OPEN_READONLY))
        } catch (ex: SQLiteException) {
            throw SearchIndexStorageException("Could not open Android SQLite database $path", ex)
        }
    }

    private companion object {
        val driver = BundledSQLiteDriver()
    }
}

private fun SQLiteStatement.bindArguments(arguments: List<Any?>) {
    arguments.forEachIndexed { index, argument ->
        val position = index + 1
        when (argument) {
            null -> bindNull(position)
            is String -> bindText(position, argument)
            is Long -> bindLong(position, argument)
            is Int -> bindLong(position, argument.toLong())
            is Double -> bindDouble(position, argument)
            is Float -> bindDouble(position, argument.toDouble())
            is ByteArray -> bindBlob(position, argument)
            else -> bindText(position, argument.toString())
        }
    }
}

private fun SQLiteStatement.readValue(index: Int): Any? = when (getColumnType(index)) {
    androidx.sqlite.SQLITE_DATA_INTEGER -> getLong(index)
    androidx.sqlite.SQLITE_DATA_FLOAT -> getDouble(index)
    androidx.sqlite.SQLITE_DATA_TEXT -> getText(index)
    androidx.sqlite.SQLITE_DATA_BLOB -> getBlob(index)
    else -> null
}
