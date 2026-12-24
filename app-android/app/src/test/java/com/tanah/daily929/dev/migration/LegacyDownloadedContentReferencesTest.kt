package com.tanah.daily929.dev.migration

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

private const val PLAYBACK_SHA = "43184843b2985ce42069d77655699e6956d0f845b64806e91cbcf3af322f01de"
private const val OTHER_SHA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
private const val VERIFIED_OGG_FILE_NAME = "$PLAYBACK_SHA.ogg"

/** Boundary coverage for the read-only downloaded-content reference classifier. */
class LegacyDownloadedContentReferencesTest {
    /** Verifies that a hash-self-consistent ogg playback file classifies as verified. */
    @Test
    fun `classifyRecitationEntry verifies a content-addressed ogg payload`() {
        val classification = LegacyDownloadedContentReferences.classifyRecitationEntry(
            LegacyDownloadedContentReferences.RecitationEntryMeasurement(
                fileName = VERIFIED_OGG_FILE_NAME,
                sizeBytes = 158_438,
                sha256 = PLAYBACK_SHA,
            ),
        )

        assertEquals(
            LegacyDownloadedContentReferences.RecitationEntryClassification.VerifiedPlayback(
                fileName = VERIFIED_OGG_FILE_NAME,
                sha256 = PLAYBACK_SHA,
                sizeBytes = 158_438,
                oggVariant = true,
            ),
            classification,
        )
    }

    /** Verifies that the archival mp3 shape classifies as a non-ogg verified playback file. */
    @Test
    fun `classifyRecitationEntry verifies an archival mp3 payload`() {
        val classification = LegacyDownloadedContentReferences.classifyRecitationEntry(
            LegacyDownloadedContentReferences.RecitationEntryMeasurement(
                fileName = "$PLAYBACK_SHA.mp3",
                sizeBytes = 400_000,
                sha256 = PLAYBACK_SHA,
            ),
        )

        assertTrue(
            classification is LegacyDownloadedContentReferences.RecitationEntryClassification.VerifiedPlayback &&
                !classification.oggVariant,
        )
    }

    /** Verifies hash comparison tolerates digest casing differences, a rendering concern only. */
    @Test
    fun `classifyRecitationEntry compares digests case-insensitively`() {
        val classification = LegacyDownloadedContentReferences.classifyRecitationEntry(
            LegacyDownloadedContentReferences.RecitationEntryMeasurement(
                fileName = "${PLAYBACK_SHA.uppercase()}.ogg",
                sizeBytes = 10,
                sha256 = PLAYBACK_SHA,
            ),
        )

        assertTrue(classification is LegacyDownloadedContentReferences.RecitationEntryClassification.VerifiedPlayback)
    }

    /** Verifies that corrupt bytes under a valid content-addressed name classify as a mismatch. */
    @Test
    fun `classifyRecitationEntry rejects bytes that do not hash to the encoded digest`() {
        val classification = LegacyDownloadedContentReferences.classifyRecitationEntry(
            LegacyDownloadedContentReferences.RecitationEntryMeasurement(
                fileName = VERIFIED_OGG_FILE_NAME,
                sizeBytes = 158_438,
                sha256 = OTHER_SHA,
            ),
        )

        assertEquals(
            LegacyDownloadedContentReferences.RecitationEntryClassification.HashMismatch(
                fileName = VERIFIED_OGG_FILE_NAME,
                sha256 = OTHER_SHA,
            ),
            classification,
        )
    }

    /** Verifies interrupted-extraction fragments classify as sweepable rather than playable. */
    @Test
    fun `classifyRecitationEntry classifies download fragments`() {
        val classification = LegacyDownloadedContentReferences.classifyRecitationEntry(
            LegacyDownloadedContentReferences.RecitationEntryMeasurement(
                fileName = "$PLAYBACK_SHA.ogg.download",
                sizeBytes = 100,
                sha256 = OTHER_SHA,
            ),
        )

        assertEquals(
            LegacyDownloadedContentReferences.RecitationEntryClassification.DownloadFragment(
                "$PLAYBACK_SHA.ogg.download",
            ),
            classification,
        )
    }

    /** Verifies foreign names classify as unrecognized instead of failing the whole listing. */
    @Test
    fun `classifyRecitationEntry classifies unrecognized entries`() {
        val classification = LegacyDownloadedContentReferences.classifyRecitationEntry(
            LegacyDownloadedContentReferences.RecitationEntryMeasurement(
                fileName = "not-a-recording.txt",
                sizeBytes = 3,
                sha256 = OTHER_SHA,
            ),
        )

        assertEquals(
            LegacyDownloadedContentReferences.RecitationEntryClassification.Unrecognized("not-a-recording.txt"),
            classification,
        )
    }

    /** Verifies truncated digests never pass the content-addressed shape gate. */
    @Test
    fun `classifyRecitationEntry rejects truncated digest names`() {
        val classification = LegacyDownloadedContentReferences.classifyRecitationEntry(
            LegacyDownloadedContentReferences.RecitationEntryMeasurement(
                fileName = "${PLAYBACK_SHA.dropLast(1)}.ogg",
                sizeBytes = 10,
                sha256 = PLAYBACK_SHA,
            ),
        )

        assertTrue(classification is LegacyDownloadedContentReferences.RecitationEntryClassification.Unrecognized)
    }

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
