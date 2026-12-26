package com.tanah.daily929.dev.search.index

import java.io.File
import java.sql.DriverManager
import java.sql.SQLException

/**
 * Read-write JDBC implementation of the search-index SQL edge — host tests
 * exercise the real engine against real SQLite semantics (FTS5 MATCH, bm25,
 * vocab tables, ATTACH) so device behavior is pinned without an emulator.
 */
internal class JdbcSearchIndexConnection private constructor(
    override val path: String,
    private val connection: java.sql.Connection,
) : SearchIndexConnection {
    override fun execute(sql: String, arguments: List<Any?>) {
        try {
            connection.prepareStatement(sql).use { statement ->
                arguments.forEachIndexed { index, argument -> statement.setObject(index + 1, argument) }
                statement.execute()
            }
        } catch (ex: SQLException) {
            throw SearchIndexStorageException("JDBC SQLite execute failed: $sql", ex)
        }
    }

    override fun queryRows(sql: String, arguments: List<Any?>): List<Map<String, Any?>> {
        try {
            connection.prepareStatement(sql).use { statement ->
                arguments.forEachIndexed { index, argument -> statement.setObject(index + 1, argument) }
                statement.executeQuery().use { resultSet ->
                    val labels = (1..resultSet.metaData.columnCount).map { index ->
                        resultSet.metaData.getColumnLabel(index)
                    }
                    val rows = mutableListOf<Map<String, Any?>>()
                    while (resultSet.next()) {
                        rows += labels.mapIndexed { index, label ->
                            label to resultSet.getObject(index + 1)
                        }.toMap()
                    }
                    return rows
                }
            }
        } catch (ex: SQLException) {
            throw SearchIndexStorageException("JDBC SQLite query failed: $sql", ex)
        }
    }

    override fun scalarText(sql: String, arguments: List<Any?>): String? {
        val rows = queryRows(sql, arguments)
        val first = rows.firstOrNull() ?: return null
        return first.values.firstOrNull()?.toString()
    }

    override fun runInTransaction(block: () -> Unit) {
        val previousAutoCommit = connection.autoCommit
        connection.autoCommit = false
        try {
            block()
            connection.commit()
        } catch (ex: Throwable) {
            connection.rollback()
            throw ex
        } finally {
            connection.autoCommit = previousAutoCommit
        }
    }

    override fun close() {
        try {
            connection.close()
        } catch (ex: SQLException) {
            // Close must not throw — the engine treats it as best effort.
            System.err.println("JDBC index close failed: ${ex.message}")
        }
    }

    /** Opens files read-write, creating them when missing — the test factory. */
    object Factory : SearchIndexConnectionFactory {
        override fun open(path: String): SearchIndexConnection = try {
            File(path).parentFile?.mkdirs()
            JdbcSearchIndexConnection(path, DriverManager.getConnection("jdbc:sqlite:$path"))
        } catch (ex: SQLException) {
            throw SearchIndexStorageException("Could not open JDBC SQLite database $path", ex)
        }
    }
}
