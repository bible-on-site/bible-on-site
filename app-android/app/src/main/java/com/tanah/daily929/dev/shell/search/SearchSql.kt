package com.tanah.daily929.dev.shell.search

import androidx.sqlite.SQLiteStatement
import androidx.sqlite.driver.bundled.BundledSQLiteDriver
import androidx.sqlite.driver.bundled.SQLITE_OPEN_CREATE
import androidx.sqlite.driver.bundled.SQLITE_OPEN_READONLY
import androidx.sqlite.driver.bundled.SQLITE_OPEN_READWRITE
import java.io.File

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

internal object AndroidSearchDatabase : SearchDatabase {
    private val driver = BundledSQLiteDriver()

    override fun open(file: File, readOnly: Boolean): SearchConnection {
        val flags = if (readOnly) SQLITE_OPEN_READONLY else SQLITE_OPEN_READWRITE or SQLITE_OPEN_CREATE
        val connection = driver.open(file.path, flags)
        return object : SearchConnection {
            override fun prepare(sql: String): SearchStatement = AndroidSearchStatement(connection.prepare(sql))
            override fun close() = connection.close()
        }
    }
}

private class AndroidSearchStatement(private val statement: SQLiteStatement) : SearchStatement {
    override fun bindText(index: Int, value: String) = statement.bindText(index, value)
    override fun getText(index: Int): String? = if (statement.isNull(index)) null else statement.getText(index)
    override fun getLong(index: Int): Long = statement.getLong(index)
    override fun step(): Boolean = statement.step()
    override fun reset() = statement.reset()
    override fun close() = statement.close()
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
