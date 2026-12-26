package com.tanah.daily929.dev.articles

import com.tanah.daily929.dev.network.ReaderAuthor
import com.tanah.daily929.dev.reader.perushim.SearchText
import java.text.Collator
import java.util.Locale

internal object AuthorsPolicy {
    fun sorted(authors: List<ReaderAuthor>): List<ReaderAuthor> {
        val collator = Collator.getInstance(Locale.forLanguageTag("he"))
        return authors.sortedWith(compareBy(collator) { it.name })
    }

    fun query(phrase: String): String = SearchText.normalize(phrase).removePrefix("הרב ")

    fun searchableText(author: ReaderAuthor): String = SearchText.normalize("${author.name} ${author.details}")

    fun countLabel(count: Int): String = if (count == 1) "מאמר אחד" else "$count מאמרים"

    fun state(matching: List<ReaderAuthor>?, loading: Boolean, query: String): AuthorsListState = when {
        matching == null && loading -> AuthorsListState.Loading
        matching == null -> AuthorsListState.Failed
        matching.isEmpty() -> AuthorsListState.Empty(
            if (query.isEmpty()) "אין רבנים זמינים כרגע" else "לא נמצאו רבנים התואמים את החיפוש",
        )
        else -> AuthorsListState.Ready(matching)
    }
}

internal class AuthorsIndex(authors: List<ReaderAuthor>) {
    private val entries = AuthorsPolicy.sorted(authors.filter { it.articlesCount > 0 })
        .map { it to AuthorsPolicy.searchableText(it) }

    fun find(query: String): List<ReaderAuthor> =
        entries.filter { (_, text) -> query in text }.map { (author, _) -> author }
}

internal sealed interface AuthorsListState {
    data object Loading : AuthorsListState
    data object Failed : AuthorsListState
    data class Empty(val message: String) : AuthorsListState
    data class Ready(val authors: List<ReaderAuthor>) : AuthorsListState
}
