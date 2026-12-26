package com.tanah.daily929.dev.sync

import com.tanah.daily929.dev.content.AndroidAtomicFileRename
import com.tanah.daily929.dev.content.AtomicFileRename
import com.tanah.daily929.dev.contract.LegacyPreferenceParser.BOOKMARKED_PEREK_NAMES_KEY
import com.tanah.daily929.dev.preferences.BookmarkNameStore
import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore
import java.io.File
import java.util.UUID
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive

/** Adds sync metadata and a write-ahead pending entry to each synced preference edit. */
class SyncStampingPreferenceStore(
    private val store: PreferenceKeyValueStore,
    nowMs: () -> Long = System::currentTimeMillis,
    private val bookmarkNamesFile: File? = null,
    atomicRename: AtomicFileRename = AndroidAtomicFileRename,
    private val onLocalEdit: () -> Unit = {},
) : PreferenceKeyValueStore by store {
    internal val pending = PendingWriteQueue(store)
    internal val metadata = SyncStampMetadata(store, pending, nowMs)
    private val names = BookmarkNameStore(store, bookmarkNamesFile, atomicRename)

    internal val deviceId: String by lazy {
        store.getString(DEVICE_ID_KEY, "").ifBlank {
            UUID.randomUUID().toString().replace("-", "").also { store.putString(DEVICE_ID_KEY, it) }
        }
    }

    override fun putInt(key: String, value: Int) = record(key, { JsonPrimitive(value) }) { putInt(key, value) }

    override fun putBoolean(key: String, value: Boolean) = record(key, { JsonPrimitive(value) }) {
        putBoolean(key, value)
    }

    override fun putString(key: String, value: String) = record(key, {
        val fileValue = bookmarkNamesFile?.takeIf { key == BOOKMARKED_PEREK_NAMES_KEY && it.exists() }?.readText()
        JsonPrimitive(fileValue ?: value)
    }) { putString(key, value) }

    override fun putDouble(key: String, value: Double) = record(key, { JsonPrimitive(value) }) {
        putDouble(key, value)
    }

    override fun remove(key: String) = record(key, { JsonNull }) { remove(key) }

    /** Performs storage-format writes without changing either sync metadata or the queue. */
    @Synchronized
    fun setWithoutSyncStamp(write: PreferenceKeyValueStore.() -> Unit) = store.write()

    /** Returns the last recorded stamps without consulting defaults or creating a local edit. */
    @Synchronized
    fun stampsSnapshot(): Map<String, PreferenceStamp> = metadata.stamps.toMap()

    internal fun read(key: String): JsonElement? = if (key == BOOKMARKED_PEREK_NAMES_KEY) {
        readNames(store, bookmarkNamesFile)?.let(::JsonPrimitive)
    } else {
        syncedPreferences.getValue(key).read(store, key)
    }

    internal fun apply(key: String, entry: CloudPreferenceEntry) {
        setWithoutSyncStamp {
            if (key == BOOKMARKED_PEREK_NAMES_KEY && bookmarkNamesFile != null) {
                names.write(if (entry.tombstone) emptyMap() else parseBookmarkNames(entry.value).orEmpty())
            } else if (entry.tombstone) {
                remove(key)
            } else {
                syncedPreferences.getValue(key).write(this, key, entry.value)
            }
        }
        metadata.stamp(key, entry)
    }

    @Synchronized
    private fun record(key: String, value: () -> JsonElement, write: PreferenceKeyValueStore.() -> Unit) {
        if (key in syncedPreferences) {
            val entryValue = value()
            val entry = CloudPreferenceEntry(entryValue, metadata.nextStamp(), deviceId, entryValue == JsonNull)
            pending.enqueue(key, entry)
            store.write()
            metadata.stamp(key, entry)
            onLocalEdit()
        } else {
            store.write()
        }
    }

    private companion object {
        const val DEVICE_ID_KEY = "cloudSyncDeviceId"
    }
}

private fun readNames(store: PreferenceKeyValueStore, file: File?): String? = if (file?.exists() == true) {
    file.readText()
} else {
    store.getString(BOOKMARKED_PEREK_NAMES_KEY, "").takeIf(String::isNotEmpty)
}
