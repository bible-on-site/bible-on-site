package com.tanah.daily929.dev.search

import java.text.Normalizer

/** Location of a search match in normalized-text coordinates. */
data class SearchMatchSpan(
    /** Zero-based normalized start offset. */
    val start: Int,
    /** Normalized length; zero anchors a position without a highlight. */
    val length: Int,
)

/**
 * Locates the exact occurrence a search result points at inside rendered
 * content. Search hits carry plain indexed text whose offsets do not survive
 * HTML rendering, niqqud, entities or generated whitespace. These helpers
 * re-locate the hit in the same normalized coordinate space the index used,
 * then project it back onto the rendered CharSequence for highlighting and
 * line measurement — the Android port of the reference `SearchMatch`.
 */
object SearchMatch {
    /**
     * Locates the hit inside a combined perush display whose contents are the
     * note rows joined with a single space. [matchedNotePlain] is the indexed
     * note body and owns identity, so sibling notes containing the same query
     * cannot steal the landing. [noteOrdinal] is the row's position inside
     * [noteContents] — the caller maps canonical `note_idx` storage identity
     * to this position because sparse note indexes are valid. When valid and
     * consistent it breaks exact duplicate-note ties at the indexed row
     * instead of the first copy; it can also restore identity when the plain
     * indexed body was not retained.
     */
    fun locateInJoinedNotes(
        noteContents: List<String>,
        matchedNotePlain: String?,
        query: String?,
        noteOrdinal: Int? = null,
    ): SearchMatchSpan? {
        val plains = noteContents.map(SearchPlainText::extract)
        val norms = plains.map(SearchText::normalize)
        val joinedNormalized = SearchText.normalize(plains.joinToString(" "))
        val needle = SearchText.normalize(query.orEmpty())
        val target = SearchText.normalize(matchedNotePlain.orEmpty())
        val positions = joinedNotePositions(norms, joinedNormalized)
        val identityIndex = noteIdentityIndex(norms, positions, target, noteOrdinal)
        val identitySpan = identityIndex?.let { index ->
            val position = positions[index]
            val inner = locateInNormalized(norms[index], needle)
            if (inner != null) {
                SearchMatchSpan(position + inner.start, inner.length)
            } else {
                SearchMatchSpan(position, 0)
            }
        }
        // No surviving note identity: the query itself picks the location.
        return identitySpan ?: locateInNormalized(joinedNormalized, needle)
    }

    /** Ordered position of every non-empty normalized note inside the joined normalized display. */
    private fun joinedNotePositions(norms: List<String>, joinedNormalized: String): IntArray {
        var searchFrom = 0
        val positions = IntArray(norms.size) { -1 }
        for (index in norms.indices) {
            val normalizedNote = norms[index]
            if (normalizedNote.isNotEmpty()) {
                val position = joinedNormalized.indexOf(normalizedNote, searchFrom)
                if (position >= 0) {
                    positions[index] = position
                    searchFrom = position + normalizedNote.length
                }
            }
        }
        return positions
    }

    /** Exact note identity: ordinal when consistent, otherwise the first exact surviving body match. */
    private fun noteIdentityIndex(
        norms: List<String>,
        positions: IntArray,
        target: String,
        noteOrdinal: Int?,
    ): Int? = when {
        noteOrdinal != null && noteOrdinal in norms.indices &&
            (target.isEmpty() || norms[noteOrdinal] == target) && positions[noteOrdinal] >= 0 -> noteOrdinal
        target.isNotEmpty() -> norms.indices.firstOrNull { norms[it] == target && positions[it] >= 0 }
        else -> null
    }

    /**
     * Locates an article hit in already-normalized content. The API excerpt
     * anchors the correct occurrence window first; inside that window the
     * normalized query narrows to the exact highlight. Semantic hits whose
     * query terms fall outside the excerpt still produce a zero-length scroll
     * anchor at the window, while a stale excerpt falls back to locating the
     * query in the full content — the reference contract exactly.
     */
    fun locateByExcerptNormalized(normalized: String, excerpt: String?, query: String?): SearchMatchSpan? {
        val needle = SearchText.normalize(query.orEmpty())
        val window = SearchText.normalize(excerpt.orEmpty())
        if (window.isNotEmpty()) {
            val position = normalized.indexOf(window)
            if (position >= 0) {
                val inner = locateInNormalized(window, needle)
                return if (inner != null) {
                    SearchMatchSpan(position + inner.start, inner.length)
                } else {
                    SearchMatchSpan(position, 0)
                }
            }
        }
        return locateInNormalized(normalized, needle)
    }

    /**
     * Finds [needle] inside already-normalized [normalized]: whole-word
     * phrase first, then bare substring, then the earliest word scoring
     * against any query term — exactly the reference ranking.
     */
    fun locateInNormalized(normalized: String, needle: String): SearchMatchSpan? {
        if (needle.isEmpty() || normalized.isEmpty()) {
            return null
        }
        return locateExact(normalized, needle) ?: locateScoringWord(normalized, needle)
    }

    /** Whole-word phrase first, bare substring second — the reference direct-match ordering. */
    private fun locateExact(normalized: String, needle: String): SearchMatchSpan? {
        val phraseIndex = (" $normalized ").indexOf(" $needle ")
        val subIndex = normalized.indexOf(needle)
        return when {
            phraseIndex >= 0 -> SearchMatchSpan(phraseIndex, needle.length)
            subIndex >= 0 -> SearchMatchSpan(subIndex, needle.length)
            else -> null
        }
    }

    /** Earliest word scoring against any query term — the spelling-tolerant fallback. */
    private fun locateScoringWord(normalized: String, needle: String): SearchMatchSpan? {
        val terms = needle.split(' ').filter { it.isNotEmpty() }
        var start = -1
        for (index in 0..normalized.length) {
            val inWord = index < normalized.length && normalized[index] != ' '
            if (inWord && start < 0) {
                start = index
            }
            if (inWord || start < 0) {
                continue
            }
            val word = normalized.substring(start, index)
            if (terms.any { SearchText.tokenScore(word, it) > 0 }) {
                return SearchMatchSpan(start, word.length)
            }
            start = -1
        }
        return null
    }

    /**
     * Projects a normalized span onto the rendered text. Every normalized
     * letter/digit maps to the raw character that produced it, so combining
     * marks, quotes and surrogate pairs never shift the result. The returned
     * end is exclusive.
     */
    fun toRawRange(rendered: CharSequence, span: SearchMatchSpan): Pair<Int, Int> {
        val map = normalizedMap(rendered)
        if (map.isEmpty()) {
            return 0 to 0
        }
        val startIndex = span.start.coerceIn(0, map.size - 1)
        val rawStart = map[startIndex]
        return if (span.length <= 0) {
            rawStart to rawStart
        } else {
            val endIndex = (span.start + span.length - 1).coerceIn(0, map.size - 1)
            var rawEnd = map[endIndex] + 1
            while (rawEnd < rendered.length && isCombiningMark(rendered[rawEnd])) {
                rawEnd += 1
            }
            rawStart to rawEnd
        }
    }

    /**
     * Maps every output character of [SearchText.normalize] to the raw UTF-16
     * index that produced it. Decomposition is per code point exactly like
     * the reference, so combining marks remain attributed to their base unit.
     */
    fun normalizedMap(raw: CharSequence): List<Int> {
        val map = ArrayList<Int>(raw.length)
        var lastEmittedSpace = true
        var index = 0
        while (index < raw.length) {
            val unitLength = if (
                Character.isHighSurrogate(raw[index]) &&
                index + 1 < raw.length &&
                Character.isLowSurrogate(raw[index + 1])
            ) 2 else 1
            val unit = raw.subSequence(index, index + unitLength).toString()
            val decomposed = Normalizer.normalize(unit, Normalizer.Form.NFD)
            for (char in decomposed) {
                if (isCombiningMark(char) || char in QUOTE_CHARS) {
                    continue
                }
                if (char.isLetterOrDigit()) {
                    map.add(index)
                    lastEmittedSpace = false
                } else if (!lastEmittedSpace) {
                    map.add(index)
                    lastEmittedSpace = true
                }
            }
            index += unitLength
        }
        if (lastEmittedSpace && map.isNotEmpty()) {
            map.removeAt(map.size - 1)
        }
        return map
    }

    private fun isCombiningMark(char: Char): Boolean {
        val type = Character.getType(char)
        return type == Character.NON_SPACING_MARK.toInt() || type == Character.COMBINING_SPACING_MARK.toInt()
    }

    private val QUOTE_CHARS = setOf('\'', '"', '׳', '״', '‘', '’', '“', '”')
}
