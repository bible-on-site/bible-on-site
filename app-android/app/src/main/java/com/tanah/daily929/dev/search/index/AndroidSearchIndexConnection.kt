package com.tanah.daily929.dev.search.index

import io.requery.android.database.sqlite.SQLiteDatabase
import java.io.File

/**
 * Bundled-SQLite implementation of the search-index SQL edge — the device
 * half of the engine seam. Framework SQLite omits FTS5 even on current Google
 * system images (the fts5 module is absent from /system/lib64/libsqlite.so),
 * so the edge binds the requery distribution, which compiles FTS5 including
 * the fts5vocab shadow exactly like the reference's bundled SQLitePCLRaw
 * runtime. The library mirrors the framework API surface one to one.
 */
internal class AndroidSearchIndexConnection private constructor(
    override val path: String,
    private val database: SQLiteDatabase,
) : SearchIndexConnection {
    override fun execute(sql: String, arguments: List<Any?>) {
        try {
            if (sql.trimStart().startsWith("PRAGMA", ignoreCase = true)) {
                // `PRAGMA journal_mode` answers the applied mode as a row even
                // when it writes, and framework `execSQL` rejects every
                // row-returning statement — durability pragmas therefore drain
                // through the query path exactly like the reference's
                // row-agnostic execute.
                database.rawQuery(sql, arguments.map { it?.toString() }.toTypedArray()).use { cursor ->
                    cursor.moveToFirst()
                }
            } else if (arguments.isEmpty()) {
                database.execSQL(sql)
            } else {
                database.execSQL(sql, arguments.toTypedArray())
            }
        } catch (ex: android.database.SQLException) {
            throw SearchIndexStorageException("Android SQLite execute failed: $sql", ex)
        }
    }

    override fun queryRows(sql: String, arguments: List<Any?>): List<Map<String, Any?>> {
        try {
            database.rawQuery(sql, arguments.map { it?.toString() }.toTypedArray()).use { cursor ->
                val rows = mutableListOf<Map<String, Any?>>()
                val labels = cursor.columnNames
                while (cursor.moveToNext()) {
                    val row = mutableMapOf<String, Any?>()
                    for (index in labels.indices) {
                        row[labels[index]] = readValue(cursor, index)
                    }
                    rows += row
                }
                return rows
            }
        } catch (ex: android.database.SQLException) {
            throw SearchIndexStorageException("Android SQLite query failed: $sql", ex)
        }
    }

    private fun readValue(cursor: android.database.Cursor, index: Int): Any? = when (cursor.getType(index)) {
        android.database.Cursor.FIELD_TYPE_INTEGER -> cursor.getLong(index)
        android.database.Cursor.FIELD_TYPE_FLOAT -> cursor.getDouble(index)
        android.database.Cursor.FIELD_TYPE_STRING -> cursor.getString(index)
        android.database.Cursor.FIELD_TYPE_BLOB -> cursor.getBlob(index)
        else -> null
    }

    override fun scalarText(sql: String, arguments: List<Any?>): String? {
        val rows = queryRows(sql, arguments)
        val first = rows.firstOrNull() ?: return null
        return first.values.firstOrNull()?.toString()
    }

    override fun runInTransaction(block: () -> Unit) {
        database.beginTransaction()
        try {
            block()
            database.setTransactionSuccessful()
        } finally {
            database.endTransaction()
        }
    }

    override fun close() {
        try {
            database.close()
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
                SQLiteDatabase.openDatabase(path, null, SQLiteDatabase.CREATE_IF_NECESSARY),
            )
        } catch (ex: android.database.SQLException) {
            throw SearchIndexStorageException("Could not open Android SQLite database $path", ex)
        }
    }

    /** Opens content databases read-only — the bundled scripture and notes pack edge. */
    object ReadOnlyFactory : SearchIndexConnectionFactory {
        override fun open(path: String): SearchIndexConnection = try {
            AndroidSearchIndexConnection(
                path,
                SQLiteDatabase.openDatabase(path, null, SQLiteDatabase.OPEN_READONLY),
            )
        } catch (ex: android.database.SQLException) {
            throw SearchIndexStorageException("Could not open Android SQLite database $path", ex)
        }
    }
}
