package com.tanah.daily929.dev.migration

/**
 * Read-only contract and classifier for the downloaded-content state a MAUI
 * install leaves on disk, pinned by the specification in
 * `docs/app/spec/durable-state.md` and `docs/app/spec/extension-packs.md` and by
 * the MAUI writers in `RecitationService`/`PerushimNotesService`. The reference
 * mechanism is content-addressed file existence — never delivery bookkeeping —
 * so continuity reduces to payload survival plus the verification contract the
 * reimplementation will re-apply at adoption time. Nothing here writes,
 * deletes, or renames; the classifier only interprets measured state.
 */
object LegacyDownloadedContentReferences {
    /** App-data relative directory holding installed recitation audio. */
    const val RECITATION_DIRECTORY = "extensions/recitation"

    /** Playback filename suffix when the catalog carries a derived ogg-opus variant. */
    const val OGG_SUFFIX = ".ogg"

    /** Playback filename suffix when only the archival MP3 exists. */
    const val MP3_SUFFIX = ".mp3"

    /** In-progress extraction fragment suffix; the app sweeps these on catalog refresh. */
    const val DOWNLOAD_FRAGMENT_SUFFIX = ".download"

    /** Notes pack database name in the app-data directory root. */
    const val NOTES_DATABASE_NAME = "sefaria-dump-5784-sivan-4.perushim_notes.sqlite"

    /** Prebuilt FTS5 index the notes pack carries, staged beside the database before adoption. */
    const val NOTES_SEARCH_INDEX_STAGED_NAME = "sefaria-dump-5784-sivan-4.hebrew_search.sqlite"

    /** Cache-directory working index the staged copy is adopted into by atomic rename. */
    const val SEARCH_INDEX_CACHE_NAME = "hebrew-search.sqlite"

    /** Tombstone suffix recording a deliberate user removal of the notes pack. */
    const val REMOVED_MARKER_SUFFIX = ".removed"

    /** Generation marker recording a notes generation that failed validation. */
    const val REJECTED_MARKER_SUFFIX = ".rejected"

    /** SQLite metadata table shared by the notes contract keys. */
    const val METADATA_TABLE = "_metadata"

    /** `_metadata` key holding the notes schema layout version; the v2 pack contract requires "2". */
    const val SCHEMA_VERSION_KEY = "schema_version"

    /** The only notes schema the current contract can read (compressed per-perek blobs). */
    const val REQUIRED_SCHEMA_VERSION = "2"

    /** `_metadata` key holding the unix-epoch-seconds generation identity of the pack. */
    const val BUILD_TIMESTAMP_KEY = "build_timestamp"

    /** `_metadata` key holding the JSON id-to-name perush mapping the pack was generated with. */
    const val PERUSH_CATALOG_KEY = "perush_catalog"

    /** Index-side metadata table holding per-corpus fingerprints. */
    const val SEARCH_METADATA_TABLE = "search_metadata"

    /** The corpus name whose fingerprint must equal the notes build timestamp for adoption. */
    const val SEARCH_METADATA_NOTES_NAME = "notes"

    /** MAUI `SearchText.NormalizationVersion`: the search normalization generation the fingerprint encodes. */
    const val SEARCH_TEXT_NORMALIZATION_VERSION = 2

    /**
     * The exact fingerprint the adoption contract expects for a notes generation:
     * MAUI `SearchIndexService.FingerprintAsync` renders `v4:{buildTimestamp}:n{normalization}`.
     */
    fun expectedNotesSearchFingerprint(notesBuildTimestamp: Long): String =
        "v4:$notesBuildTimestamp:n$SEARCH_TEXT_NORMALIZATION_VERSION"

    private const val CONTENT_ADDRESSED_HEX_LENGTH = 64

    private val CONTENT_ADDRESSED_NAME = Regex("[0-9a-fA-F]{$CONTENT_ADDRESSED_HEX_LENGTH}\\.(ogg|mp3)")

    /** One measured recitation directory entry: name plus the SHA-256 of its bytes. */
    data class RecitationEntryMeasurement(
        val fileName: String,
        val sizeBytes: Long,
        val sha256: String,
    )

    /** Per-entry classification of one file in the recitation extension directory. */
    sealed interface RecitationEntryClassification {
        val fileName: String

        /**
         * Content-addressed playback file whose bytes hash to the name-encoded digest —
         * the exact verification the spec defines as the install-state input.
         */
        data class VerifiedPlayback(
            override val fileName: String,
            val sha256: String,
            val sizeBytes: Long,
            val oggVariant: Boolean,
        ) : RecitationEntryClassification

        /** Valid content-addressed name shape whose bytes do not match the encoded digest. */
        data class HashMismatch(
            override val fileName: String,
            val sha256: String,
        ) : RecitationEntryClassification

        /** A `.download` fragment: an interrupted write the owning app sweeps on refresh. */
        data class DownloadFragment(override val fileName: String) : RecitationEntryClassification

        /** Anything else: foreign to the contract and orphan-swept by the owning app. */
        data class Unrecognized(override val fileName: String) : RecitationEntryClassification
    }

    /** Measured `_metadata` contract values of the notes database, when it opened read-only. */
    data class NotesMetadataMeasurement(
        val schemaVersion: String?,
        val buildTimestamp: Long?,
        val perushCatalogEntries: Int?,
    )

    /** Measured state of one notes-pack payload file (database or search index). */
    data class PayloadMeasurement(
        val present: Boolean,
        val sizeBytes: Long?,
        val sha256: String?,
    )

    /**
     * Classifies one recitation directory entry against the content-addressed
     * verification contract. Hash comparison is case-insensitive because hex
     * digest casing is a rendering choice, not part of the digest.
     */
    fun classifyRecitationEntry(measurement: RecitationEntryMeasurement): RecitationEntryClassification = when {
        measurement.fileName.endsWith(DOWNLOAD_FRAGMENT_SUFFIX) ->
            RecitationEntryClassification.DownloadFragment(measurement.fileName)

        !CONTENT_ADDRESSED_NAME.matches(measurement.fileName) ->
            RecitationEntryClassification.Unrecognized(measurement.fileName)

        nameDigest(measurement.fileName).equals(measurement.sha256, ignoreCase = true) ->
            RecitationEntryClassification.VerifiedPlayback(
                fileName = measurement.fileName,
                sha256 = measurement.sha256,
                sizeBytes = measurement.sizeBytes,
                oggVariant = measurement.fileName.endsWith(OGG_SUFFIX),
            )

        else -> RecitationEntryClassification.HashMismatch(measurement.fileName, measurement.sha256)
    }

    private fun nameDigest(fileName: String): String = fileName.substring(0, CONTENT_ADDRESSED_HEX_LENGTH)

    /**
     * True when the measured schema version satisfies the v2 notes contract —
     * the first gate the owning app's validation applies before any content use.
     */
    fun notesSchemaVersionCompatible(schemaVersion: String?): Boolean = schemaVersion == REQUIRED_SCHEMA_VERSION

    /**
     * True when the measured metadata carries everything the owning app's
     * validation reads: the compatible schema version, a positive generation
     * timestamp, and a non-empty perush-catalog snapshot. The catalog-identity
     * comparison against the bundled catalog is an adoption-time concern of the
     * reimplementation; continuity requires exactly these inputs to survive.
     */
    fun notesMetadataSupportsReuse(metadata: NotesMetadataMeasurement): Boolean =
        notesSchemaVersionCompatible(metadata.schemaVersion) &&
            metadata.buildTimestamp != null &&
            metadata.buildTimestamp > 0 &&
            metadata.perushCatalogEntries != null &&
            metadata.perushCatalogEntries > 0

    /**
     * True when the measured notes state counts as reusable content: the metadata contract
     * supports reuse AND no removal tombstone is present. MAUI writes the tombstone before
     * deleting the database so an interrupted removal still records the user's intent, and
     * its init honors the tombstone even when the database bytes still exist — removal
     * intent strictly dominates content presence, so a tombstoned database is never reusable
     * no matter how valid its metadata measures.
     */
    fun notesDatabaseReusable(metadata: NotesMetadataMeasurement?, removedMarkerPresent: Boolean): Boolean =
        !removedMarkerPresent && metadata != null && notesMetadataSupportsReuse(metadata)

    /**
     * True when the search-index fingerprint measured from `search_metadata`
     * is exactly the fingerprint the notes generation produces — the pairing
     * the owning app requires before adopting a staged index instead of rebuilding.
     */
    fun searchIndexMatchesNotesGeneration(indexFingerprint: String?, notesBuildTimestamp: Long?): Boolean =
        indexFingerprint != null && notesBuildTimestamp != null &&
            indexFingerprint == expectedNotesSearchFingerprint(notesBuildTimestamp)
}
