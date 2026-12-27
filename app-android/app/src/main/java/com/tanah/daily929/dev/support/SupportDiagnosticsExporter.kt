package com.tanah.daily929.dev.support

import android.content.ClipData
import android.content.Context
import android.content.Intent
import com.tanah.daily929.dev.config.LayeredAppConfiguration
import java.io.File
import java.io.IOException
import java.util.Date

internal object SupportDiagnosticsExporter {
    const val TITLE = "ייצוא לוגים לתמיכה"
    private const val MAX_REPORTS = 5

    fun export(context: Context, configuration: LayeredAppConfiguration): Result<Unit> = export(
        cache = { context.cacheDir },
        collect = { SupportDiagnosticsCollector.collect(context, configuration) },
        isSymbolicLink = SupportDiagnosticsProvider.androidSymlinkProbe,
        share = { file, report ->
            val uri = SupportDiagnosticsProvider.contentUri(context.packageName, file.name)
            val send = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_SUBJECT, file.name)
                putExtra(Intent.EXTRA_TEXT, report)
                putExtra(Intent.EXTRA_STREAM, uri)
                clipData = ClipData.newRawUri(file.name, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            context.startActivity(Intent.createChooser(send, TITLE))
        },
    )

    fun export(
        cache: () -> File,
        collect: () -> String,
        isSymbolicLink: (File) -> Boolean,
        timestampMillis: Long = System.currentTimeMillis(),
        share: (File, String) -> Unit,
    ): Result<Unit> = runCatching {
        val report = SupportLogRedactor.redact(collect())
        share(writeReport(cache(), report, timestampMillis, isSymbolicLink), report)
    }

    @Synchronized
    private fun writeReport(
        cache: File,
        report: String,
        timestampMillis: Long,
        isSymbolicLink: (File) -> Boolean,
    ): File {
        val directory = SupportDiagnosticsProvider.directory(cache, isSymbolicLink)
            ?: throw IOException("Invalid diagnostics directory")
        val stamp = supportUtcFormat("yyyyMMdd_HHmmss").format(Date(timestampMillis))
        val file = File(directory, "support_diagnostics_$stamp.txt")
        if ((!directory.isDirectory && !directory.mkdirs()) || file != file.canonicalFile) {
            throw IOException("Diagnostics cache or file unavailable")
        }
        file.writeText(report)
        pruneReports(directory, file)
        return file
    }

    private fun pruneReports(directory: File, file: File) {
        val reports = directory.listFiles { candidate ->
            candidate != file && candidate.isFile && SupportDiagnosticsProvider.reportName.matches(candidate.name)
        } ?: throw IOException("Could not list cached diagnostics")
        for (stale in reports.sortedByDescending { it.name }.drop(MAX_REPORTS - 1)) {
            if (!stale.delete()) throw IOException("Could not prune cached diagnostics")
        }
    }
}
