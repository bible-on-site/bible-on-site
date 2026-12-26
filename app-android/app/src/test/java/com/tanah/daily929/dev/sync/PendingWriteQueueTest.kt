package com.tanah.daily929.dev.sync

import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** Host coverage for persisted, coalesced pending writes. */
class PendingWriteQueueTest {
    /** An ACK for the first snapshot must not retire a later edit of the same key. */
    @Test
    fun coalescesAcrossRestartsAndAcknowledgesOnlyTheSnapshot() {
        val raw = InMemoryPreferenceStore()
        val preferences = AppPreferences(SyncStampingPreferenceStore(raw, { 5 }))
        preferences.lastLearntPerek = 10
        preferences.lastLearntPerek = 20

        val queue = PendingWriteQueue(raw)
        val outgoing = queue.snapshot()
        val edit = outgoing.getValue(LAST_LEARNT)
        assertEquals(JsonPrimitive(20), edit.value)
        assertEquals(6L, edit.updatedAtMs)

        preferences.lastLearntPerek = null
        queue.acknowledge(outgoing)
        val remaining = PendingWriteQueue(raw).snapshot()
        assertEquals(mapOf(LAST_LEARNT to edit.copy(value = JsonNull, updatedAtMs = 7, tombstone = true)), remaining)

        queue.acknowledge(remaining)
        assertTrue(PendingWriteQueue(raw).snapshot().isEmpty())
    }

    private companion object {
        const val LAST_LEARNT = "lastLearntPerek"
    }
}
