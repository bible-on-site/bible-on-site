package com.tanah.daily929.dev.sync

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** MAUI users document fixtures for the Android Firestore boundary. */
class FirestorePreferencesCodecTest {
    private val entries = "entries"
    private val stamp = "updatedAt"
    private val value = "value"
    private val device = "deviceId"
    private val tombstone = "tombstone"
    private val writer = "donor"
    private val deleted = "deleted"

    /** Checks the wire envelope and all canonical value shapes, including unknown keys. */
    @Test
    fun roundTripsMauiScalarsAndTombstones() {
        val document = mapOf(
            "qriynotEnabled" to mapOf(stamp to 12L, value to false, device to writer),
            "lastLearntPerek" to mapOf(stamp to 13L, value to 999L),
            "readingLetterSpacing" to mapOf(stamp to 14L, value to 1.0),
            "bookmarkedPerekNames" to mapOf(stamp to 15L, value to """{"11":"Name"}"""),
            "future.name" to mapOf(stamp to 16L, value to "007"),
            "futureNullable" to mapOf(stamp to 17L, value to null),
            "futureWideInteger" to mapOf(stamp to 18L, value to Long.MAX_VALUE),
            deleted to mapOf(stamp to 19L, tombstone to true, device to writer),
        )
        val envelope = mapOf("schemaVersion" to 1L, device to writer, entries to document)
        val decoded = checkNotNull(FirestorePreferencesCodec.decode(envelope))

        assertEquals(JsonPrimitive("007"), decoded.getValue("future.name").value)
        assertEquals(CloudPreferenceEntry(JsonNull, 19L, writer, true), decoded.getValue(deleted))
        assertEquals(envelope, FirestorePreferencesCodec.encode(decoded, writer))
    }

    /** Canonical writes use Firestore's Long and Double rather than host numeric variants. */
    @Test
    fun canonicalizesNumbersAndClearsOppositeFieldsForMerge() {
        val document = mapOf(
            "integer" to mapOf(stamp to 1.toByte(), value to 9.toShort()),
            "decimal" to mapOf(stamp to 2, value to 2.25f, tombstone to false),
            deleted to mapOf(stamp to 3L, value to listOf("ignored"), tombstone to true),
        )
        val decoded = checkNotNull(FirestorePreferencesCodec.decode(mapOf(entries to document)))
        val deletion = Any()
        val encoded = FirestorePreferencesCodec.encode(decoded, writer, deletedField = deletion)

        assertEquals(
            mapOf(
                "integer" to mapOf(stamp to 1L, value to 9L, tombstone to deletion),
                "decimal" to mapOf(stamp to 2L, value to 2.25, tombstone to deletion),
                deleted to mapOf(stamp to 3L, tombstone to true, value to deletion),
            ),
            encoded[entries],
        )
    }

    /** Invalid entries are skipped independently; empty and missing documents remain distinct. */
    @Test
    fun skipsMalformedEntriesWithoutDroppingValidSiblings() {
        val document = mapOf(
            42 to mapOf(stamp to 1L, value to 2L),
            "notMap" to true,
            "missingStamp" to mapOf(value to false),
            "negativeStamp" to mapOf(stamp to -1L, tombstone to true),
            "nonIntegralStamp" to mapOf(stamp to 1.5, value to true),
            "invalidStamp" to mapOf(stamp to "unknown", value to true),
            "list" to mapOf(stamp to 1L, value to listOf(1L)),
            "map" to mapOf(stamp to 1L, value to mapOf("x" to 1L)),
            "valid" to mapOf(stamp to 2L, value to true, tombstone to "true", device to 3L),
        )

        assertNull(FirestorePreferencesCodec.decode(null))
        assertEquals(emptyMap<String, CloudPreferenceEntry>(), FirestorePreferencesCodec.decode(mapOf(entries to 1)))
        assertEquals(
            mapOf("valid" to CloudPreferenceEntry(JsonPrimitive(true), 2L, "")),
            FirestorePreferencesCodec.decode(mapOf(entries to document)),
        )
    }
}
