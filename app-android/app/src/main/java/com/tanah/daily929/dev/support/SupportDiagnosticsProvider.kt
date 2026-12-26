package com.tanah.daily929.dev.support

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.database.MatrixCursor
import android.net.Uri
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import java.io.File
import java.io.FileNotFoundException

/** Read-only access to reports explicitly shared from the private diagnostics cache. */
class SupportDiagnosticsProvider : ContentProvider() {
    override fun onCreate(): Boolean = true

    override fun getType(uri: Uri): String? = resolveFile(uri)?.let { "text/plain" }

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        if (mode != "r" && mode != "rt") throw FileNotFoundException("Support diagnostics are read-only")
        val file = resolveFile(uri) ?: throw FileNotFoundException("Unknown support diagnostics report")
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
        return MatrixCursor(columns.toTypedArray()).apply {
            addRow(columns.map { column ->
                when (column) {
                    OpenableColumns.DISPLAY_NAME -> file.name
                    OpenableColumns.SIZE -> file.length()
                    else -> null
                }
            })
        }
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
        val cache = context?.cacheDir ?: return null
        return uri.pathSegments.singleOrNull()?.let { resolveReport(cache, it) }
    }

    /** Report URI and private cache path rules. */
    companion object {
        private const val DIRECTORY_NAME = "support-diagnostics"
        internal val reportName = Regex("""support_diagnostics_[0-9]{8}_[0-9]{6}\.txt""")

        /** Content URI of one generated report. */
        fun contentUri(packageName: String, fileName: String): Uri = Uri.Builder()
            .scheme("content")
            .authority("$packageName.support-diagnostics")
            .appendPath(fileName)
            .build()

        internal fun directory(cache: File): File? {
            val directory = File(cache.canonicalFile, DIRECTORY_NAME)
            return directory.takeIf { it == it.canonicalFile }
        }

        internal fun resolveReport(cache: File, name: String): File? {
            val directory = directory(cache)?.takeIf { reportName.matches(name) } ?: return null
            val file = File(directory, name)
            return file.takeIf { it == it.canonicalFile && it.isFile }
        }
    }
}
