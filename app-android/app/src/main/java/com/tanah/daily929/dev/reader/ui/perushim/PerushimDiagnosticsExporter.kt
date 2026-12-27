package com.tanah.daily929.dev.reader.ui.perushim

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import com.tanah.daily929.dev.reader.perushim.PerushimDiagnosticsProvider
import com.tanah.daily929.dev.reader.perushim.PerushimNotesDiagnostics
import com.tanah.daily929.dev.reader.perushim.PerushimNotesService
import java.io.File
import java.io.IOException
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Support-diagnostics share edge: writes the canonical diagnostics report into
 * the cache-backed provider directory and hands it to the share sheet. Export
 * failures degrade to a stderr note exactly like the reference support flow.
 */
internal class PerushimDiagnosticsExporter(
    private val notesService: PerushimNotesService,
) {
    /** Writes the diagnostics report and launches the share chooser. */
    fun export(context: Context) {
        try {
            val stamp = DIAGNOSTICS_TIME_FORMAT.format(Date())
            val report = PerushimNotesDiagnostics.report(notesService)
            val directory = File(context.cacheDir, PerushimDiagnosticsProvider.DIRECTORY_NAME).apply { mkdirs() }
            val file = File(directory, "perushim_diagnostics_$stamp.txt")
            file.writeText(report)
            val uri = PerushimDiagnosticsProvider.contentUri(context.packageName, file.name)
            val send = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_SUBJECT, file.name)
                putExtra(Intent.EXTRA_TEXT, report)
                putExtra(Intent.EXTRA_STREAM, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            context.startActivity(Intent.createChooser(send, "ייצוא לוגים - פירושים"))
        } catch (ex: IOException) {
            System.err.println("Export perushim logs write failed: ${ex.javaClass.simpleName}")
        } catch (ex: IllegalArgumentException) {
            System.err.println("Export perushim logs provider failed: ${ex.javaClass.simpleName}")
        } catch (ex: ActivityNotFoundException) {
            System.err.println("No share target available for perushim diagnostics: ${ex.javaClass.simpleName}")
        }
    }

    private companion object {
        private val DIAGNOSTICS_TIME_FORMAT = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).apply {
            timeZone = TimeZone.getTimeZone("UTC")
        }
    }
}
