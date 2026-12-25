package com.tanah.daily929.dev.search

import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json

/**
 * Recent-search phrases — the exact port of the reference
 * `SearchHistoryService`: up to twenty entries most-recent-first,
 * deduplicated by normalized form, entries trimmed to at most 512 chars,
 * corrupt storage degrading to empty. History is local-only — never
 * cloud-synced.
 */
object SearchHistoryLogic {
    /** The preference key the reference persists under. */
    const val STORAGE_KEY = "RecentSearches.v1"

    /** Maximum retained entries. */
    const val MAXIMUM_ITEMS = 20

    /** Maximum phrase length retained or remembered. */
    const val MAXIMUM_PHRASE_LENGTH = 512

    private val json = Json { ignoreUnknownKeys = true }
    private val serializer = ListSerializer(String.serializer())

    /**
     * Reads the stored entries: most-recent-first, blank and oversized entries
     * dropped, duplicates collapsed by normalized form, corrupt JSON degrading
     * to empty.
     */
    fun read(serialized: String): List<String> {
        val decoded = try {
            json.decodeFromString(serializer, serialized)
        } catch (_: kotlinx.serialization.SerializationException) {
            null
        } catch (_: IllegalArgumentException) {
            null
        }
        return decoded.orEmpty()
            .filter { it.isNotBlank() && it.length <= MAXIMUM_PHRASE_LENGTH }
            .distinctBy { SearchText.normalize(it) }
            .take(MAXIMUM_ITEMS)
    }

    /**
     * Prepends [phrase] to the history and renders the persisted form:
     * trimmed, deduplicated by normalized form, capped at the entry count.
     * Blank or oversized phrases leave the stored list unchanged.
     */
    fun remember(serialized: String, phrase: String): String {
        val trimmed = phrase.trim()
        val current = read(serialized)
        if (trimmed.isEmpty() || trimmed.length > MAXIMUM_PHRASE_LENGTH) {
            return json.encodeToString(serializer, current)
        }
        val normalized = SearchText.normalize(trimmed)
        val items = current.filter { SearchText.normalize(it) != normalized }
            .toMutableList()
        items.add(0, trimmed)
        return json.encodeToString(serializer, items.take(MAXIMUM_ITEMS))
    }
}

/**
 * The stateful recent-searches store over a string preference edge — the
 * persistence-binding wrapper of [SearchHistoryLogic]. Reads tolerate absent
 * storage as empty; writes persist the rendered form immediately. Local-only
 * by contract — the store never syncs.
 */
class SearchHistory(
    /** Reads the persisted serialized form, or null when nothing was ever stored. */
    private val readStored: () -> String?,
    /** Persists the serialized form. */
    private val writeStored: (String) -> Unit,
) {
    /** Current entries, most-recent-first. */
    val entries: List<String>
        @Synchronized get() = SearchHistoryLogic.read(readStored().orEmpty())

    /**
     * Records [phrase] as the newest entry — the submit-path dedup, trim and
     * cap rules of the logic object.
     */
    @Synchronized
    fun record(phrase: String) {
        writeStored(SearchHistoryLogic.remember(readStored().orEmpty(), phrase))
    }

    /** Whether any entries exist — the surface hides the history section otherwise. */
    fun isEmpty(): Boolean = entries.isEmpty()
}
