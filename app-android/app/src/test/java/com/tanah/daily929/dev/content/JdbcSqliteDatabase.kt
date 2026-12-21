package com.tanah.daily929.dev.content

import java.io.File
import java.nio.file.Files
import java.sql.DriverManager
import java.sql.PreparedStatement
import java.sql.SQLException
import org.sqlite.SQLiteConfig

internal class JdbcSqliteDatabase private constructor(
    private val connection: java.sql.Connection,
) : SqliteDatabase {
    override fun <T> query(
        sql: String,
        arguments: List<String?>,
        mapper: (SqliteRow) -> T,
    ): List<T> = try {
        executeQuery(sql, arguments, mapper)
    } catch (ex: SQLException) {
        throw SqliteAccessException("JDBC SQLite query failed", ex)
    }

    private fun <T> executeQuery(
        sql: String,
        arguments: List<String?>,
        mapper: (SqliteRow) -> T,
    ): List<T> = connection.prepareStatement(sql).use { statement ->
        arguments.forEachIndexed { index, argument -> statement.setObject(index + 1, argument) }
        readRows(statement, mapper)
    }

    private fun <T> readRows(statement: PreparedStatement, mapper: (SqliteRow) -> T): List<T> =
        statement.executeQuery().use { resultSet ->
            val labels = (1..resultSet.metaData.columnCount).map { index ->
                resultSet.metaData.getColumnLabel(index)
            }
            val rows = mutableListOf<T>()
            while (resultSet.next()) {
                val values = labels.mapIndexed { index, label ->
                    label to resultSet.getObject(index + 1)
                }.toMap()
                rows += mapper(SqliteRow(values))
            }
            rows
        }

    override fun close() {
        connection.close()
    }

    object Factory : SqliteDatabaseFactory {
        override fun openReadOnly(databaseFile: File): SqliteDatabase = try {
            val config = SQLiteConfig()
            config.setReadOnly(true)
            JdbcSqliteDatabase(
                DriverManager.getConnection(
                    "jdbc:sqlite:${databaseFile.absolutePath}",
                    config.toProperties(),
                ),
            )
        } catch (ex: SQLException) {
            throw SqliteAccessException("Could not open JDBC SQLite database", ex)
        }
    }
}

internal fun createSqliteDatabase(
    file: File,
    schemaFileName: String,
    statements: List<String> = emptyList(),
) {
    check(!file.exists() || file.delete()) { "Could not replace test database ${file.path}" }
    DriverManager.getConnection("jdbc:sqlite:${file.absolutePath}").use { connection ->
        connection.createStatement().use { statement ->
            for (sql in sqliteSchemaStatements(schemaFileName) + statements) {
                statement.execute(sql)
            }
        }
    }
}

internal fun sqliteSchemaStatements(schemaFileName: String): List<String> {
    val schema = repositoryFile("data/sqlite/$schemaFileName").readText(Charsets.UTF_8)
    return schema.lineSequence()
        .map { line -> line.replace(SQL_LINE_COMMENT, "") }
        .joinToString("\n")
        .split(';')
        .map(String::trim)
        .filter(String::isNotEmpty)
}

internal fun repositoryFile(relativePath: String): File = File(repositoryRoot(), relativePath)

internal fun withTemporaryDirectory(block: (File) -> Unit) {
    val directory = Files.createTempDirectory("android-sqlite-contract").toFile()
    try {
        block(directory)
    } finally {
        directory.deleteRecursively()
    }
}

private fun repositoryRoot(): File {
    val workingDirectory = System.getProperty("user.dir") ?: error("JVM user.dir is unavailable")
    var current = File(workingDirectory).canonicalFile
    while (true) {
        if (File(current, "data/sqlite/tanah_structure.sql").isFile) {
            return current
        }
        current = current.parentFile ?: error("Could not locate repository root from test working directory")
    }
}

private val SQL_LINE_COMMENT = Regex("--.*")
