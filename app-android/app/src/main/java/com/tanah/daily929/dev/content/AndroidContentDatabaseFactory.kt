package com.tanah.daily929.dev.content

import android.content.Context
import android.database.Cursor
import android.database.DatabaseErrorHandler
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteException
import android.system.ErrnoException
import android.system.Os
import com.tanah.daily929.dev.diagnostics.AndroidPlatformDiagnostics
import java.io.File
import java.io.IOException
import java.io.InputStream

/** Android asset-backed binary source. Assets can be reopened, as the refresh contract requires. */
class AndroidAssetBinarySource(context: Context, private val assetName: String) : PackagedBinarySource {
    private val assets = context.applicationContext.assets

    /** Opens a fresh asset stream or throws the platform's missing-asset [IOException]. */
    override fun open(): InputStream = assets.open(assetName)
}

/** Android runtime rename edge using the platform rename syscall. */
object AndroidAtomicFileRename : AtomicFileRename {
    /** Atomically replaces [destination] with [source] through Android's `rename` syscall. */
    override fun rename(source: File, destination: File) {
        try {
            Os.rename(source.absolutePath, destination.absolutePath)
        } catch (ex: ErrnoException) {
            throw IOException("Could not replace '${destination.path}' with '${source.path}'", ex)
        }
    }
}

/** Android `SQLiteDatabase` implementation of the host-testable SQL access seam. */
class AndroidSqliteDatabase private constructor(
    private val database: SQLiteDatabase,
) : SqliteDatabase {
    /** Runs a bounded query through an Android cursor and materializes typed row values. */
    override fun <T> query(
        sql: String,
        arguments: List<String?>,
        mapper: (SqliteRow) -> T,
    ): List<T> {
        return try {
            database.rawQuery(sql, arguments.toTypedArray()).use { cursor ->
                val rows = mutableListOf<T>()
                while (cursor.moveToNext()) {
                    rows += mapper(cursor.toSqliteRow())
                }
                rows
            }
        } catch (ex: SQLiteException) {
            throw SqliteAccessException("Android SQLite query failed", ex)
        }
    }

    /** Closes the platform database. */
    override fun close() = database.close()

    private fun Cursor.toSqliteRow(): SqliteRow {
        val values = mutableMapOf<String, Any?>()
        for (index in 0 until columnCount) {
            values[getColumnName(index)] = when (getType(index)) {
                Cursor.FIELD_TYPE_NULL -> null
                Cursor.FIELD_TYPE_INTEGER -> getLong(index)
                Cursor.FIELD_TYPE_FLOAT -> getDouble(index)
                Cursor.FIELD_TYPE_BLOB -> getBlob(index)
                else -> getString(index)
            }
        }
        return SqliteRow(values)
    }

    /**
     * Factory for read-only Android SQLite connections. With no [errorHandler] the platform
     * installs `DefaultDatabaseErrorHandler`, which deletes a database file — and its sidecars —
     * when corruption surfaces, even for a read-only connection. That recovery behavior is right
     * for the app's own regenerable working copies, but measuring foreign content (migration
     * probes, adoption-time validation of MAUI-left payloads) must never destroy the measured
     * bytes: pass an explicit no-op handler so corruption propagates as an exception instead.
     */
    class Factory(private val errorHandler: DatabaseErrorHandler? = null) : SqliteDatabaseFactory {
        /** Opens [databaseFile] read-only and wraps SQLite failures in the platform-neutral exception. */
        override fun openReadOnly(databaseFile: File): SqliteDatabase = try {
            AndroidSqliteDatabase(
                if (errorHandler != null) {
                    SQLiteDatabase.openDatabase(
                        databaseFile.absolutePath,
                        null,
                        SQLiteDatabase.OPEN_READONLY,
                        errorHandler,
                    )
                } else {
                    SQLiteDatabase.openDatabase(
                        databaseFile.absolutePath,
                        null,
                        SQLiteDatabase.OPEN_READONLY,
                    )
                },
            )
        } catch (ex: SQLiteException) {
            throw SqliteAccessException("Could not open SQLite database '${databaseFile.name}'", ex)
        }
    }
}

/** Factory for Android runtime edges of bundled content databases. */
object AndroidContentDatabaseFactory {
    /**
     * Creates a bundled content database using app-private files storage, packaged assets,
     * Android SQLite, and the atomic platform rename edge. [sourceVersion] must be the installed
     * development build's `{version}+{build}` identity when available; pass null to force the
     * conservative hash-verification path.
     */
    fun create(
        context: Context,
        contract: BundledContentDatabaseContract,
        sourceVersion: String?,
    ): BundledContentDatabase {
        val applicationContext = context.applicationContext
        return BundledContentDatabase(
            contract = contract,
            packagedSource = AndroidAssetBinarySource(applicationContext, contract.fileName),
            databaseFactory = AndroidSqliteDatabase.Factory(),
            sourceVersion = sourceVersion,
            workingDirectory = applicationContext.filesDir,
            platformEdges = BundledContentPlatformEdges(
                atomicRename = AndroidAtomicFileRename,
                diagnosticLogger = AndroidPlatformDiagnostics.createLogger(),
            ),
        )
    }
}
