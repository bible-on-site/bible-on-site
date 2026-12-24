package com.tanah.daily929.dev.migration

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

private const val PLAYBACK_SHA = "43184843b2985ce42069d77655699e6956d0f845b64806e91cbcf3af322f01de"
private const val OTHER_SHA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
private const val VERIFIED_OGG_FILE_NAME = "$PLAYBACK_SHA.ogg"

/** Boundary coverage for the recitation entry classification of the reference classifier. */
class LegacyDownloadedContentReferencesRecitationTest {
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
}
