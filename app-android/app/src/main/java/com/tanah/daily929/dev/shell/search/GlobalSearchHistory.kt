package com.tanah.daily929.dev.shell.search

import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore
import com.tanah.daily929.dev.reader.perushim.SearchText
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json

internal class GlobalSearchHistory(private val store: PreferenceKeyValueStore) {
    fun read(): List<String> = try {
        clean(Json.decodeFromString<List<String>>(store.getString(KEY, "[]")))
    } catch (_: SerializationException) {
        emptyList()
    }

    fun record(phrase: String): List<String> {
        val recent = read()
        val entry = phrase.trim().take(MAX_LENGTH).trimEnd()
        if (SearchText.normalize(entry).isEmpty()) {
            return recent
        }
        return clean(listOf(entry) + recent).also { store.putString(KEY, Json.encodeToString(it)) }
    }

    private fun clean(phrases: List<String>): List<String> = phrases.asSequence()
        .map(String::trim)
        .filter { it.isNotEmpty() && it.length <= MAX_LENGTH }
        .distinctBy(SearchText::normalize)
        .take(MAX_RECENT)
        .toList()

    private companion object {
        const val KEY = "RecentSearches.v1"
        const val MAX_LENGTH = 512
        const val MAX_RECENT = 20
    }
}
