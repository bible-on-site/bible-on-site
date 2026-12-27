package com.tanah.daily929.dev.shell.search

import java.io.File
import java.sql.DriverManager
import java.sql.PreparedStatement
import java.sql.ResultSet
import java.sql.SQLException

internal object JdbcSearchDatabase : SearchDatabase {
    override fun open(file: File, readOnly: Boolean): SearchConnection {
        val mode = if (readOnly) "ro" else "rwc"
        val connection = sqlite { DriverManager.getConnection("jdbc:sqlite:${file.toURI()}?mode=$mode") }
        return object : SearchConnection {
            override fun prepare(sql: String): SearchStatement = sqlite {
                JdbcStatement(connection.prepareStatement(sql))
            }
            override fun close() = sqlite { connection.close() }
        }
    }
}

private class JdbcStatement(private val statement: PreparedStatement) : SearchStatement {
    private var result: ResultSet? = null
    private var executed = false

    override fun bindText(index: Int, value: String) = sqlite { statement.setString(index, value) }
    override fun getText(index: Int): String? = sqlite { checkNotNull(result).getString(index + 1) }
    override fun getLong(index: Int): Long = sqlite { checkNotNull(result).getLong(index + 1) }
    override fun close() = sqlite { statement.close() }

    override fun step(): Boolean = sqlite {
        if (!executed) {
            executed = true
            if (statement.execute()) result = statement.resultSet
        }
        result?.next() == true
    }

    override fun reset() {
        sqlite {
            result?.close()
            result = null
            executed = false
        }
    }
}

private inline fun <T> sqlite(block: () -> T): T = try {
    block()
} catch (ex: SQLException) {
    throw SearchSqliteException("SQLite search failed", ex)
}
