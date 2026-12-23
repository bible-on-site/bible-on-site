package com.tanah.daily929.dev.debugshell

import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.content.ContentDatabaseOpenResult
import com.tanah.daily929.dev.content.SqliteAccessException

internal class BundledContentProbe(
    private val databaseFactory: DebugContentDatabaseFactory,
) {
    fun run(): DebugShellProbeResult {
        val openResult = databaseFactory.create(BundledContentDatabaseContracts.PERUSHIM_CATALOG).open()
        return when (openResult) {
            is ContentDatabaseOpenResult.Ready -> readCatalog(openResult)
            is ContentDatabaseOpenResult.Unavailable -> result(
                status = DebugShellProbeStatus.DEGRADED,
                summary = "perushim catalog unavailable: ${openResult.reason.name.lowercase()}",
            )
        }
    }

    private fun readCatalog(ready: ContentDatabaseOpenResult.Ready): DebugShellProbeResult = try {
        val summary = ready.database.use { database ->
            val count = database.query("SELECT COUNT(*) AS count FROM perush") { row ->
                row.long("count")
            }.single() ?: 0L
            val firstName = database.query("SELECT name FROM perush ORDER BY priority ASC LIMIT 1") { row ->
                row.string("name")
            }.firstOrNull()?.takeUnless(String::isEmpty) ?: "none"
            "perushim catalog read; rows=$count; first=${singleLine(firstName)}; " +
                "fingerprint=${ready.fingerprint ?: "absent"}"
        }
        result(DebugShellProbeStatus.SUCCESS, summary)
    } catch (_: SqliteAccessException) {
        result(DebugShellProbeStatus.FAILURE, "perushim catalog query failed")
    }

    private fun singleLine(value: String): String = value
        .replace('\r', ' ')
        .replace('\n', ' ')

    private fun result(status: DebugShellProbeStatus, summary: String) = DebugShellProbeResult(
        kind = DebugShellProbeKind.BUNDLED_SQLITE,
        status = status,
        summary = summary,
    )
}
