package com.tanah.daily929.dev.shell.search

import androidx.sqlite.SQLiteException
import androidx.sqlite.SQLiteStatement
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import androidx.sqlite.driver.bundled.SQLITE_OPEN_CREATE
import androidx.sqlite.driver.bundled.SQLITE_OPEN_READONLY
import androidx.sqlite.driver.bundled.SQLITE_OPEN_READWRITE
import java.io.File
import java.io.IOException

internal fun interface SearchDatabase {
    fun open(file: File, readOnly: Boolean): SearchConnection
}

internal interface SearchConnection : AutoCloseable {
    fun prepare(sql: String): SearchStatement
}

internal interface SearchStatement : AutoCloseable {
    fun bindText(index: Int, value: String)
    fun getText(index: Int): String?
    fun getLong(index: Int): Long
    fun getInt(index: Int): Int = getLong(index).toInt()
    fun step(): Boolean
    fun reset()
}

/** SQLite failure inside a search-index file; content-pack databases use SqliteAccessException. */
internal class SearchSqliteException(message: String, cause: Throwable) : Exception(message, cause)

internal object AndroidSearchDatabase : SearchDatabase {
    private val driver = BundledSQLiteDriver()

    override fun open(file: File, readOnly: Boolean): SearchConnection = searchSqlite {
        val flags = if (readOnly) SQLITE_OPEN_READONLY else SQLITE_OPEN_READWRITE or SQLITE_OPEN_CREATE
        val connection = driver.open(file.path, flags)
        object : SearchConnection {
            override fun prepare(sql: String): SearchStatement = searchSqlite {
                AndroidSearchStatement(connection.prepare(sql))
            }
            override fun close() = searchSqlite { connection.close() }
        }
    }
}

private class AndroidSearchStatement(private val statement: SQLiteStatement) : SearchStatement {
    override fun bindText(index: Int, value: String) = searchSqlite { statement.bindText(index, value) }
    override fun getText(index: Int): String? = searchSqlite {
        if (statement.isNull(index)) null else statement.getText(index)
    }
    override fun getLong(index: Int): Long = searchSqlite { statement.getLong(index) }
    override fun step(): Boolean = searchSqlite { statement.step() }
    override fun reset() = searchSqlite { statement.reset() }
    override fun close() = searchSqlite { statement.close() }
}

private inline fun <T> searchSqlite(block: () -> T): T = try {
    block()
} catch (ex: SQLiteException) {
    throw SearchSqliteException("Android SQLite search failed", ex)
}

internal fun SearchConnection.execute(sql: String, vararg args: String) {
    prepare(sql).use { statement ->
        statement.bind(args.asList())
        statement.step()
    }
}

internal fun <T> SearchConnection.rows(
    sql: String,
    args: List<String> = emptyList(),
    map: (SearchStatement) -> T,
): List<T> = prepare(sql).use { statement ->
    statement.bind(args)
    buildList { while (statement.step()) add(map(statement)) }
}

internal fun SearchStatement.bind(args: List<String>) {
    args.forEachIndexed { index, value -> bindText(index + 1, value) }
}

/** Replaces the disposable cache once when its own SQLite edge fails; content sources use different exceptions. */
internal class SearchCacheRecovery(private val cache: File) {
    suspend fun <T> run(operation: suspend () -> T): T = try {
        operation()
    } catch (ex: SearchSqliteException) {
        retryWhenCacheExists(ex, operation)
    }

    private suspend fun <T> retryWhenCacheExists(failure: Exception, operation: suspend () -> T): T {
        if (!deleteDatabaseFiles(failure)) throw failure
        return operation()
    }

    private fun deleteDatabaseFiles(failure: Exception): Boolean {
        val files = listOf(cache) + SQLITE_SIDECAR_SUFFIXES.map { File(cache.path + it) }
        val existing = files.filter(File::isFile)
        val undeleted = existing.filter { !it.delete() }
        if (undeleted.isNotEmpty()) throw IOException("Could not delete corrupt search cache", failure)
        return existing.isNotEmpty()
    }

    private companion object {
        val SQLITE_SIDECAR_SUFFIXES = listOf("-journal", "-shm", "-wal")
    }
}
