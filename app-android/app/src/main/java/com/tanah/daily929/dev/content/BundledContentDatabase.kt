package com.tanah.daily929.dev.content

import com.tanah.daily929.dev.diagnostics.DiagnosticEvent
import com.tanah.daily929.dev.diagnostics.DiagnosticLogger
import com.tanah.daily929.dev.diagnostics.DiagnosticSeverity
import java.io.File
import java.io.IOException

/** Machine-actionable reason a bundled content database cannot be opened. */
enum class ContentDatabaseUnavailableReason {
    /** Neither a packaged source nor a retained offline working copy could be used. */
    PACKAGED_SOURCE_UNAVAILABLE,

    /** SQLite could not open or read the working copy, including corrupt bytes. */
    UNREADABLE_DATABASE,

    /** Required client-visible tables or columns are absent. */
    SCHEMA_MISMATCH,

    /** Required content fingerprint metadata is absent or malformed. */
    CONTENT_FINGERPRINT_MISMATCH,
}

/** Result of opening one bundled content database. */
sealed interface ContentDatabaseOpenResult {
    /** The database is refreshed, schema-validated, read-only, and ready for bounded contract queries. */
    data class Ready(
        /** Open read-only database owned by the caller. */
        val database: SqliteDatabase,
        /** Content fingerprint metadata value when the contract requires one. */
        val fingerprint: String?,
    ) : ContentDatabaseOpenResult

    /** Content is unavailable and callers must degrade without crashing or partially using it. */
    data class Unavailable(
        /** Machine-actionable unavailability class. */
        val reason: ContentDatabaseUnavailableReason,
        /** Human-readable diagnostic detail without asset contents or secrets. */
        val detail: String,
    ) : ContentDatabaseOpenResult
}

/** Runtime platform edges used by the bundled content database contract. */
data class BundledContentPlatformEdges(
    /**
     * Atomic same-directory file replacement edge. There is no portable default
     * because the correct primitive is platform-specific.
     */
    val atomicRename: AtomicFileRename,
    /** Structured diagnostics edge; pure contract tests default to no output. */
    val diagnosticLogger: DiagnosticLogger = DiagnosticLogger.NO_OP,
)

/**
 * Orchestrates the bundled SQLite contract: refresh the working copy from packaged bytes,
 * retain an existing copy for offline use when the package is absent, validate schema/fingerprint
 * shape before trust, and expose only crash-free open results to feature code.
 */
class BundledContentDatabase(
    /** Versioned file/schema contract being opened. */
    private val contract: BundledContentDatabaseContract,
    /** Re-openable packaged bytes for this application build. */
    private val packagedSource: PackagedBinarySource,
    /** Platform SQL edge used to open the refreshed copy read-only. */
    private val databaseFactory: SqliteDatabaseFactory,
    /** `{version}+{build}` source identity recorded in `.srcver`; null always hash-verifies. */
    private val sourceVersion: String?,
    workingDirectory: File,
    platformEdges: BundledContentPlatformEdges,
) {
    private val installer = BundledSqliteInstaller(
        workingDirectory,
        platformEdges.atomicRename,
        validatePackagedCandidate = ::validPackagedCandidate,
    )
    private val diagnosticLogger = platformEdges.diagnosticLogger

    /** Opens the validated database, degrading missing/corrupt/mismatched input without throwing. */
    fun open(): ContentDatabaseOpenResult {
        val result = when (val refreshed = refreshFile()) {
            is RefreshOutcome.Failed -> unavailable(
                ContentDatabaseUnavailableReason.PACKAGED_SOURCE_UNAVAILABLE,
                "packaged source unavailable and no offline copy exists",
                refreshed.cause,
            )
            is RefreshOutcome.Refreshed -> openDatabase(refreshed.file)
        }
        reportIfUnavailable(result)
        return result
    }

    private fun reportIfUnavailable(result: ContentDatabaseOpenResult) {
        if (result is ContentDatabaseOpenResult.Unavailable) {
            diagnosticLogger.log(
                DiagnosticEvent(
                    severity = DiagnosticSeverity.WARNING,
                    component = "content-database",
                    action = "open",
                    subject = contract.diagnosticName,
                    detail = result.reason.name.lowercase(),
                ),
            )
        }
    }

    private fun refreshFile(): RefreshOutcome = try {
        RefreshOutcome.Refreshed(installer.refresh(contract.fileName, packagedSource, sourceVersion))
    } catch (ex: IOException) {
        RefreshOutcome.Failed(ex)
    }

    private fun validPackagedCandidate(databaseFile: File): Boolean =
        when (val result = openDatabase(databaseFile)) {
            is ContentDatabaseOpenResult.Ready -> {
                result.database.close()
                true
            }
            is ContentDatabaseOpenResult.Unavailable -> false
        }

    private fun openDatabase(databaseFile: File): ContentDatabaseOpenResult {
        val database = try {
            databaseFactory.openReadOnly(databaseFile)
        } catch (ex: SqliteAccessException) {
            return unavailable(ContentDatabaseUnavailableReason.UNREADABLE_DATABASE, "database open failed", ex)
        }
        return validateOpened(database)
    }

    private fun validateOpened(database: SqliteDatabase): ContentDatabaseOpenResult {
        val validation = try {
            ContentDatabaseValidator.validate(database, contract)
        } catch (ex: SqliteAccessException) {
            database.close()
            return unavailable(ContentDatabaseUnavailableReason.UNREADABLE_DATABASE, "database schema probe failed", ex)
        }
        return when (validation) {
            is ContentDatabaseValidation.Valid -> ContentDatabaseOpenResult.Ready(
                database = database,
                fingerprint = validation.fingerprint,
            )
            is ContentDatabaseValidation.Invalid -> unavailableInvalidSchema(database, validation)
        }
    }

    private fun unavailableInvalidSchema(
        database: SqliteDatabase,
        validation: ContentDatabaseValidation.Invalid,
    ): ContentDatabaseOpenResult.Unavailable {
        database.close()
        val reason = when (validation.rejection) {
            ContentDatabaseRejection.SCHEMA_MISMATCH -> ContentDatabaseUnavailableReason.SCHEMA_MISMATCH
            ContentDatabaseRejection.CONTENT_FINGERPRINT_MISMATCH ->
                ContentDatabaseUnavailableReason.CONTENT_FINGERPRINT_MISMATCH
        }
        return ContentDatabaseOpenResult.Unavailable(reason, validation.detail)
    }

    private fun unavailable(
        reason: ContentDatabaseUnavailableReason,
        detail: String,
        cause: Exception,
    ): ContentDatabaseOpenResult.Unavailable = ContentDatabaseOpenResult.Unavailable(
        reason = reason,
        detail = "$detail: ${cause.message ?: cause.javaClass.simpleName}",
    )

    private sealed interface RefreshOutcome {
        data class Refreshed(val file: File) : RefreshOutcome
        data class Failed(val cause: IOException) : RefreshOutcome
    }
}
