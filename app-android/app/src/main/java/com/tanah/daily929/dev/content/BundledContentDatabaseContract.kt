package com.tanah.daily929.dev.content

import com.tanah.daily929.dev.diagnostics.DiagnosticEvent

/** Required shape of one client-visible SQLite table. */
data class ContentTableContract(
    /** Table name exactly as stored in SQLite. */
    val name: String,
    /** Columns the app contract reads; extra generated columns are allowed. */
    val columns: Set<String>,
) {
    init {
        require(SQLITE_IDENTIFIER.matches(name)) { "Invalid SQLite table name: $name" }
        require(columns.isNotEmpty()) { "Table $name must require at least one column" }
        for (column in columns) {
            require(SQLITE_IDENTIFIER.matches(column)) { "Invalid SQLite column name: $column" }
        }
    }

    private companion object {
        private val SQLITE_IDENTIFIER = Regex("[A-Za-z_][A-Za-z0-9_]*")
    }
}

/** Versioned file and schema surface of one bundled content database. */
data class BundledContentDatabaseContract(
    /** Packaged and working-copy filename. */
    val fileName: String,
    /** Stable low-cardinality database identity used in structured diagnostics. */
    val diagnosticName: String,
    /** Client-read tables that must exist before content can be trusted. */
    val tables: List<ContentTableContract>,
    /** `_metadata` key whose positive integer value anchors cross-database compatibility. */
    val fingerprintMetadataKey: String? = null,
) {
    init {
        require(fileName.isNotBlank()) { "Database file name must not be blank" }
        require(!fileName.contains('/') && !fileName.contains('\\')) {
            "Database file name must not contain path separators"
        }
        require(DiagnosticEvent.isMachineToken(diagnosticName)) {
            "Database diagnostic name must be a machine token"
        }
        require(tables.isNotEmpty()) { "Database contract must contain tables" }
        require(tables.map(ContentTableContract::name).distinct().size == tables.size) {
            "Database contract table names must be unique"
        }
        if (fingerprintMetadataKey != null) {
            val metadata = tables.firstOrNull { it.name == METADATA_TABLE }
            require(metadata != null && metadata.columns.containsAll(METADATA_COLUMNS)) {
                "A fingerprinted database contract must include the $METADATA_TABLE shape"
            }
        }
    }

    private companion object {
        private const val METADATA_TABLE = "_metadata"
    }
}

private const val METADATA_TABLE_NAME = "_metadata"
private const val PEREK_ID_COLUMN = "perek_id"
private const val READING_ID_COLUMN = "reading_id"
private const val SCHEME_ID_COLUMN = "scheme_id"
private const val ORDINAL_COLUMN = "ordinal"
private const val START_PEREK_ID_COLUMN = "start_perek_id"
private const val START_PASUK_COLUMN = "start_pasuk"
private const val END_PEREK_ID_COLUMN = "end_perek_id"
private const val END_PASUK_COLUMN = "end_pasuk"
private const val LABEL_COLUMN = "label"
private const val SLUG_COLUMN = "slug"
private const val ROLE_COLUMN = "role"
private const val SOURCE_COLUMN = "source"
private const val CUSTOM_COLUMN = "custom"
private const val NOTE_COLUMN = "note"
private const val DIVISION_ID_COLUMN = "division_id"
private const val UNIT_ID_COLUMN = "unit_id"
private val METADATA_COLUMNS = setOf("key", "value")

/** Exact bundled content database contracts from the Android behavioral specification. */
object BundledContentDatabaseContracts {
    /** Bundled Tanah content database filename. */
    const val TANAH_VIEW_FILE_NAME = "sefaria-dump-5784-sivan-4.tanah_view.sqlite"

    /** Bundled commentary catalog database filename. */
    const val PERUSHIM_CATALOG_FILE_NAME = "sefaria-dump-5784-sivan-4.perushim_catalog.sqlite"

    /** Client-visible schema surface of the bundled Tanah content database. */
    val TANAH_VIEW = BundledContentDatabaseContract(
        fileName = TANAH_VIEW_FILE_NAME,
        diagnosticName = "tanah-view",
        tables = listOf(
            table(
                "tanah_sefer",
                "id", "name", "tanach_us_name", "perek_id_from", "perek_id_to",
            ),
            table("tanah_perek", "id", "perek", "header"),
            table(
                "tanah_additional",
                "id", "sefer_id", "perek_from", "perek_to", "letter", "tanach_us_name",
            ),
            table("tanah_pasuk_segment", "id", PEREK_ID_COLUMN, "pasuk_id", "segment_type"),
            table("tanah_pasuk_segment_value", "id", "value"),
            table("tanah_pasuk_segment_qri_ktiv_offset", "id", "qri_ktiv_offset"),
            table("tanah_perek_date", PEREK_ID_COLUMN, "cycle", "date", "hebdate", "star_rise"),
            table(
                "tanah_reading_unit",
                DIVISION_ID_COLUMN, UNIT_ID_COLUMN, SLUG_COLUMN, "sefer_id", "unit_order", "heading", "closing_break",
            ),
            table(
                "tanah_reading_unit_range",
                DIVISION_ID_COLUMN, UNIT_ID_COLUMN, "range_index", "auxiliary_ordinal", "auxiliary_id",
                "auxiliary_label", START_PEREK_ID_COLUMN, START_PASUK_COLUMN, "start_segment_index",
                END_PEREK_ID_COLUMN, END_PASUK_COLUMN, "end_segment_index",
            ),
            table(
                "tanah_perek_metric",
                PEREK_ID_COLUMN, "word_count", "estimated_seconds", "words_per_minute",
                "calc_version", "source_hash",
            ),
            table(
                "tanah_perek_pasuk_metric",
                PEREK_ID_COLUMN, "pasuk", "word_count", "cumulative_words", "calc_version",
            ),
            table("tanah_parasha_reading", "id", "kind", "applicability"),
            table(
                "tanah_parasha_reading_unit",
                READING_ID_COLUMN, "unit_position", DIVISION_ID_COLUMN, UNIT_ID_COLUMN,
            ),
            table(
                "tanah_parasha_aliyah",
                READING_ID_COLUMN, SCHEME_ID_COLUMN, ORDINAL_COLUMN, ROLE_COLUMN, LABEL_COLUMN,
                START_PEREK_ID_COLUMN, START_PASUK_COLUMN,
            ),
            table("tanah_parasha_aliyah_scheme", "id", LABEL_COLUMN, "scheme_order"),
            table(
                "tanah_parasha_aliyah_alternative",
                READING_ID_COLUMN, SCHEME_ID_COLUMN, ORDINAL_COLUMN, "alternative",
                START_PEREK_ID_COLUMN, START_PASUK_COLUMN, CUSTOM_COLUMN, SOURCE_COLUMN,
            ),
            table(
                "tanah_parasha_occasion",
                SLUG_COLUMN, "occasion_order", "name", "group_name", "with_weekly_parasha",
            ),
            table("tanah_parasha_occasion_note", SLUG_COLUMN, "note_index", NOTE_COLUMN),
            table(
                "tanah_parasha_occasion_haftarah",
                SLUG_COLUMN, "auxiliary_ordinal", "auxiliary_id", "auxiliary_label", "range_index",
                START_PEREK_ID_COLUMN, START_PASUK_COLUMN, END_PEREK_ID_COLUMN, END_PASUK_COLUMN, NOTE_COLUMN,
            ),
            table(
                "tanah_parasha_occasion_division",
                SLUG_COLUMN, DIVISION_ID_COLUMN, "division_order", LABEL_COLUMN, SOURCE_COLUMN,
            ),
            table(
                "tanah_parasha_occasion_division_custom",
                SLUG_COLUMN, DIVISION_ID_COLUMN, "custom_order", CUSTOM_COLUMN,
            ),
            table(
                "tanah_parasha_occasion_aliyah",
                SLUG_COLUMN, DIVISION_ID_COLUMN, ORDINAL_COLUMN, ROLE_COLUMN, LABEL_COLUMN, "scroll",
                START_PEREK_ID_COLUMN, START_PASUK_COLUMN, END_PEREK_ID_COLUMN, END_PASUK_COLUMN,
            ),
        ),
    )

    /** Client-visible schema and content fingerprint surface of the bundled commentary catalog. */
    val PERUSHIM_CATALOG = BundledContentDatabaseContract(
        fileName = PERUSHIM_CATALOG_FILE_NAME,
        diagnosticName = "perushim-catalog",
        fingerprintMetadataKey = "build_timestamp",
        tables = listOf(
            ContentTableContract(METADATA_TABLE_NAME, METADATA_COLUMNS),
            table("perush", "id", "name", "priority"),
        ),
    )

    private fun table(name: String, vararg columns: String) = ContentTableContract(name, columns.toSet())
}
