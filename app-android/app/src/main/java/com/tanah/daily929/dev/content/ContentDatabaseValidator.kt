package com.tanah.daily929.dev.content

/** Why a SQLite file cannot be trusted as the requested content database. */
enum class ContentDatabaseRejection {
    /** A required client-visible table or column is absent. */
    SCHEMA_MISMATCH,

    /** Required `_metadata` content fingerprint is absent or malformed. */
    CONTENT_FINGERPRINT_MISMATCH,
}

/** Result of validating an opened SQLite database against a content contract. */
sealed interface ContentDatabaseValidation {
    /** The schema and fingerprint contract matched; [fingerprint] is the metadata value when required. */
    data class Valid(val fingerprint: String?) : ContentDatabaseValidation

    /** The database is a valid SQLite file but does not satisfy the requested content contract. */
    data class Invalid(
        /** Machine-actionable rejection class. */
        val rejection: ContentDatabaseRejection,
        /** Human-readable missing-shape detail safe for diagnostics. */
        val detail: String,
    ) : ContentDatabaseValidation
}

/** Host-testable schema and metadata verifier for bundled content databases. */
object ContentDatabaseValidator {
    private const val METADATA_TABLE = "_metadata"
    private const val MIN_UNIX_TIMESTAMP_EXCLUSIVE = 0L

    /**
     * Validates the client-read schema surface and, when configured, that the content fingerprint
     * metadata is a positive unix timestamp integer. SQL failures deliberately propagate as
     * [SqliteAccessException] so the caller can treat the database as unreadable/corrupt.
     */
    fun validate(
        database: SqliteDatabase,
        contract: BundledContentDatabaseContract,
    ): ContentDatabaseValidation =
        schemaMismatch(database, contract) ?: fingerprintValidation(database, contract)

    private fun schemaMismatch(
        database: SqliteDatabase,
        contract: BundledContentDatabaseContract,
    ): ContentDatabaseValidation.Invalid? {
        val existingTables = database.query(
            "SELECT name FROM sqlite_master WHERE type = 'table'",
        ) { row -> row.string("name") }
            .filterNotNull()
            .toSet()
        val missingTables = contract.tables.map(ContentTableContract::name)
            .filterNot(existingTables::contains)
            .toSet()
        val missingColumns = contract.tables
            .filter { existingTables.contains(it.name) }
            .mapNotNull { table -> missingColumns(database, table)?.let { table.name to it } }
            .toMap()
        return if (missingTables.isNotEmpty() || missingColumns.isNotEmpty()) {
            ContentDatabaseValidation.Invalid(
                rejection = ContentDatabaseRejection.SCHEMA_MISMATCH,
                detail = schemaDetail(missingTables, missingColumns),
            )
        } else {
            null
        }
    }

    private fun missingColumns(database: SqliteDatabase, table: ContentTableContract): Set<String>? {
        val existingColumns = database.query(
            "PRAGMA table_info(${quoteIdentifier(table.name)})",
        ) { row -> row.string("name") }
            .filterNotNull()
            .toSet()
        val missing = table.columns - existingColumns
        return missing.takeIf { it.isNotEmpty() }
    }

    private fun fingerprintValidation(
        database: SqliteDatabase,
        contract: BundledContentDatabaseContract,
    ): ContentDatabaseValidation =
        contract.fingerprintMetadataKey?.let { key -> fingerprintValidation(database, key) }
            ?: ContentDatabaseValidation.Valid(null)

    private fun fingerprintValidation(database: SqliteDatabase, fingerprintKey: String): ContentDatabaseValidation {
        val fingerprint = database.query(
            "SELECT value FROM $METADATA_TABLE WHERE key = ? LIMIT 1",
            listOf(fingerprintKey),
        ) { row -> row.string("value") }
            .firstOrNull()
        val fingerprintValue = fingerprint?.toLongOrNull()
        return if (fingerprintValue != null && fingerprintValue > MIN_UNIX_TIMESTAMP_EXCLUSIVE) {
            ContentDatabaseValidation.Valid(fingerprint)
        } else {
            ContentDatabaseValidation.Invalid(
                rejection = ContentDatabaseRejection.CONTENT_FINGERPRINT_MISMATCH,
                detail = "metadata key '$fingerprintKey' must contain a positive integer",
            )
        }
    }

    private fun schemaDetail(
        missingTables: Set<String>,
        missingColumns: Map<String, Set<String>>,
    ): String {
        val details = mutableListOf<String>()
        if (missingTables.isNotEmpty()) {
            details += "missing tables: ${missingTables.sorted().joinToString(",")}"
        }
        for ((table, columns) in missingColumns.toSortedMap()) {
            details += "$table missing columns: ${columns.sorted().joinToString(",")}"
        }
        return details.joinToString("; ")
    }

    private fun quoteIdentifier(identifier: String): String =
        "\"" + identifier.replace("\"", "\"\"") + "\""
}
