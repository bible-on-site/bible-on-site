package com.tanah.daily929.dev.content

import java.io.File
import java.io.IOException
import java.io.InputStream

/** Failure reported by a platform SQLite edge while opening or reading a database. */
class SqliteAccessException(message: String, cause: Throwable) : Exception(message, cause)

/** Re-openable source for a packaged binary payload, such as an Android asset. */
fun interface PackagedBinarySource {
    /** Opens a fresh stream at the start of the payload. */
    @Throws(IOException::class)
    fun open(): InputStream
}

/** Platform edge that opens SQLite databases without leaking an Android type into contract logic. */
fun interface SqliteDatabaseFactory {
    /** Opens [databaseFile] read-only or throws [SqliteAccessException]. */
    @Throws(SqliteAccessException::class)
    fun openReadOnly(databaseFile: File): SqliteDatabase
}

/** Minimal typed SQLite surface needed by host-testable content contracts. */
interface SqliteDatabase : AutoCloseable {
    /**
     * Runs [sql] with positional bound text [arguments] and materializes each row through [mapper].
     * Contract queries are bounded schema/metadata/aggregate reads; feature paging remains a
     * later consumer decision. SQLite failures are thrown as [SqliteAccessException].
     */
    @Throws(SqliteAccessException::class)
    fun <T> query(
        sql: String,
        arguments: List<String?> = emptyList(),
        mapper: (SqliteRow) -> T,
    ): List<T>

    /** Closes the database. Implementations used by the contract layer must not throw here. */
    override fun close()
}

/** One SQLite result row indexed by result-column label. */
class SqliteRow(private val values: Map<String, Any?>) {
    /** Returns the raw value for [column], or `null` when absent or SQLite NULL. */
    fun value(column: String): Any? = values[column]

    /** Returns [column] as text when SQLite produced a text value. */
    fun string(column: String): String? = values[column] as? String

    /** Returns [column] as a long when SQLite produced any numeric value. */
    fun long(column: String): Long? = (values[column] as? Number)?.toLong()

    /** Returns [column] as bytes when SQLite produced a blob value. */
    fun bytes(column: String): ByteArray? = values[column] as? ByteArray
}
