package com.tanah.daily929.dev.reader.perushim

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import java.io.File
import java.io.FileNotFoundException

/**
 * Read-only provider for generated perushim diagnostic reports. The provider
 * exposes only files already created inside one private cache subdirectory;
 * path traversal, writes, and deletion are impossible by construction.
 */
class PerushimDiagnosticsProvider : ContentProvider() {
    override fun onCreate(): Boolean = true

    override fun getType(uri: Uri): String? =
        if (resolveFile(uri) != null) "text/plain" else null

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        if (mode != "r" && mode != "rt") {
            throw FileNotFoundException("Perushim diagnostics are read-only")
        }
        val file = resolveFile(uri) ?: throw FileNotFoundException("Unknown diagnostics report")
        return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY)
    }

    override fun query(
        uri: Uri,
        projection: Array<out String>?,
        selection: String?,
        selectionArgs: Array<out String>?,
        sortOrder: String?,
    ): Cursor? {
        val file = resolveFile(uri) ?: return null
        val columns = projection?.toList() ?: listOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
        val cursor = MatrixCursor(columns.toTypedArray())
        cursor.addRow(columns.map { column ->
            when (column) {
                OpenableColumns.DISPLAY_NAME -> file.name
                OpenableColumns.SIZE -> file.length()
                else -> null
            }
        })
        return cursor
    }

    override fun insert(uri: Uri, values: ContentValues?): Uri? = null

    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?): Int = 0

    override fun update(
        uri: Uri,
        values: ContentValues?,
        selection: String?,
        selectionArgs: Array<out String>?,
    ): Int = 0

    private fun resolveFile(uri: Uri): File? {
        val context = context
        val fileName = uri.pathSegments.singleOrNull()
        if (context == null || fileName == null || !validReportName(fileName)) {
            return null
        }
        val canonicalDirectory = File(context.cacheDir, DIRECTORY_NAME).canonicalFile
        val canonicalFile = File(canonicalDirectory, fileName).canonicalFile
        return canonicalFile.takeIf { it.parentFile == canonicalDirectory && it.isFile }
    }

    private fun validReportName(fileName: String): Boolean =
        fileName.endsWith(".txt") && !fileName.contains('/') && !fileName.contains('\\')

    /** Provider constants and content-URI construction. */
    companion object {
        /** Private cache subdirectory shared by the sheet export action and this provider. */
        const val DIRECTORY_NAME = "perushim-diagnostics"

        /** Content URI of one already-written report file. */
        fun contentUri(packageName: String, fileName: String): Uri = Uri.Builder()
            .scheme("content")
            .authority("$packageName.perushim-diagnostics")
            .appendPath(fileName)
            .build()
    }
}
