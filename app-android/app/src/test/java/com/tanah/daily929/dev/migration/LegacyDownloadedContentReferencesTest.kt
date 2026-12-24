package com.tanah.daily929.dev.migration

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Boundary coverage for the notes and search-index contract of the reference classifier. */
class LegacyDownloadedContentReferencesTest {
    /** Verifies the v2 schema gate accepts exactly the contract version. */
    @Test
    fun `notesSchemaVersionCompatible accepts only the v2 contract`() {
        assertTrue(LegacyDownloadedContentReferences.notesSchemaVersionCompatible("2"))
        assertFalse(LegacyDownloadedContentReferences.notesSchemaVersionCompatible("1"))
        assertFalse(LegacyDownloadedContentReferences.notesSchemaVersionCompatible("3"))
        assertFalse(LegacyDownloadedContentReferences.notesSchemaVersionCompatible(null))
    }

    /** Verifies reuse support requires schema, generation, and the catalog snapshot together. */
    @Test
    fun `notesMetadataSupportsReuse requires every validation input`() {
        val complete = LegacyDownloadedContentReferences.NotesMetadataMeasurement(
            schemaVersion = "2",
            buildTimestamp = 1_719_000_000,
            perushCatalogEntries = 217,
        )

        assertTrue(LegacyDownloadedContentReferences.notesMetadataSupportsReuse(complete))
        assertFalse(
            LegacyDownloadedContentReferences.notesMetadataSupportsReuse(complete.copy(schemaVersion = "1")),
        )
        assertFalse(
            LegacyDownloadedContentReferences.notesMetadataSupportsReuse(complete.copy(buildTimestamp = null)),
        )
        assertFalse(
            LegacyDownloadedContentReferences.notesMetadataSupportsReuse(complete.copy(buildTimestamp = 0)),
        )
        assertFalse(
            LegacyDownloadedContentReferences.notesMetadataSupportsReuse(complete.copy(perushCatalogEntries = null)),
        )
        assertFalse(
            LegacyDownloadedContentReferences.notesMetadataSupportsReuse(complete.copy(perushCatalogEntries = 0)),
        )
    }

    /** Verifies removal intent strictly dominates content presence, however valid the metadata. */
    @Test
    fun `notesDatabaseReusable honors the removal tombstone over any metadata state`() {
        val complete = LegacyDownloadedContentReferences.NotesMetadataMeasurement(
            schemaVersion = "2",
            buildTimestamp = 1_719_000_000,
            perushCatalogEntries = 217,
        )

        // The installed shape: valid metadata, no tombstone.
        assertTrue(LegacyDownloadedContentReferences.notesDatabaseReusable(complete, removedMarkerPresent = false))
        // The interrupted-removal shape: MAUI writes the tombstone before deleting the
        // database, so a crash can leave both — the tombstone must win even though the
        // database metadata measures fully reuse-compatible.
        assertFalse(LegacyDownloadedContentReferences.notesDatabaseReusable(complete, removedMarkerPresent = true))
        // The completed-removal shape: tombstone and no database.
        assertFalse(LegacyDownloadedContentReferences.notesDatabaseReusable(null, removedMarkerPresent = true))
        // The never-installed shape.
        assertFalse(LegacyDownloadedContentReferences.notesDatabaseReusable(null, removedMarkerPresent = false))
        // Metadata that fails validation never rescues the verdict, tombstone or not.
        val incompatible = complete.copy(schemaVersion = "1")
        assertFalse(LegacyDownloadedContentReferences.notesDatabaseReusable(incompatible, removedMarkerPresent = false))
        assertFalse(LegacyDownloadedContentReferences.notesDatabaseReusable(incompatible, removedMarkerPresent = true))
    }

    /** Verifies the index-adoption fingerprint pairing follows the exact v4 fingerprint shape. */
    @Test
    fun `searchIndexMatchesNotesGeneration pairs fingerprints with the notes generation`() {
        val fingerprint = LegacyDownloadedContentReferences.expectedNotesSearchFingerprint(1_719_000_000)

        assertEquals("v4:1719000000:n2", fingerprint)
        assertTrue(
            LegacyDownloadedContentReferences.searchIndexMatchesNotesGeneration(fingerprint, 1_719_000_000),
        )
        assertFalse(
            LegacyDownloadedContentReferences.searchIndexMatchesNotesGeneration("v4:1719000001:n2", 1_719_000_000),
        )
        assertFalse(
            LegacyDownloadedContentReferences.searchIndexMatchesNotesGeneration("1719000000", 1_719_000_000),
        )
        assertFalse(LegacyDownloadedContentReferences.searchIndexMatchesNotesGeneration(null, 1_719_000_000))
        assertFalse(LegacyDownloadedContentReferences.searchIndexMatchesNotesGeneration(fingerprint, null))
    }
}
