package com.tanah.daily929.dev.search

import java.text.Normalizer
import java.util.Locale

/**
 * Shared Hebrew search normalization, plain-text extraction, scoring and
 * snippet highlighting — the exact port of the reference `SearchText` helper
 * whose semantics the delivered-index pipeline
 * (`data/sefaria/pipelines/perushim-view search_text.rs`) and the website
 * search share. Every port emits the same plain text and normalized tokens
 * for the same input, which is what makes a pipeline-built index readable
 * here without any device-side reconciliation.
 */
object SearchText {
    /**
     * Normalization generation folded into every search-index fingerprint
     * (`v4:{content-id}:n{version}`). Bump when [normalize]/[plainText]
     * semantics change so the pipeline and the app regenerate matching
     * indexes. Mirrors the reference `SearchText.NormalizationVersion` and
     * the pipeline's `NORM_VERSION`.
     */
    const val NORMALIZATION_VERSION = 2

    private val QUOTE_CHARS = setOf('\'', '"', '׳', '״', '‘', '’', '“', '”')


    /**
     * NFD-normalizes, strips combining marks (niqqud/teamim) and every
     * apostrophe/quote variant, keeps letters/digits lowercased, and folds
     * all other runs to one space.
     */
    fun normalize(text: String): String {
        val decomposed = Normalizer.normalize(text, Normalizer.Form.NFD)
        val builder = StringBuilder(decomposed.length)
        for (char in decomposed) {
            appendNormalizedChar(builder, char)
        }
        return builder.toString().trim()
    }

    private fun appendNormalizedChar(builder: StringBuilder, char: Char) {
        val type = Character.getType(char)
        if (type == Character.NON_SPACING_MARK.toInt() || type == Character.COMBINING_SPACING_MARK.toInt()) {
            return
        }
        if (char in QUOTE_CHARS) {
            return
        }
        if (char.isLetterOrDigit()) {
            builder.append(char.lowercase(Locale.ROOT))
        } else if (builder.isNotEmpty() && builder.last() != ' ') {
            builder.append(' ')
        }
    }

    /** Normalizes and splits into tokens, dropping empty runs. */
    fun tokens(text: String): List<String> =
        normalize(text).split(' ').filter { it.isNotEmpty() }

    /**
     * Scores [text] against an already-normalized query — hot loops normalize
     * the query once instead of per candidate. Exact match scores 110, a
     * phrase matching whole words 100, otherwise the minimum per-term best
     * token score when every term scores, zero otherwise.
     */
    fun scoreNormalized(text: String, normalizedQuery: String): Int {
        val normalized = normalize(text)
        val words = normalized.split(' ').filter { it.isNotEmpty() }
        val scores = normalizedQuery.split(' ').filter { it.isNotEmpty() }
            .map { term -> words.maxOfOrNull { word -> tokenScore(word, term) } ?: 0 }
        return when {
            normalizedQuery.isEmpty() -> 0
            normalized == normalizedQuery -> SCORE_EXACT
            " $normalized ".contains(" $normalizedQuery ") -> SCORE_PHRASE
            scores.isNotEmpty() && scores.all { it > 0 } -> scores.min()
            else -> 0
        }
    }

    /** Per-token score shared by scoring and match location: exact 90, prefix 80, fuzzy 60. */
    internal fun tokenScore(word: String, term: String): Int {
        val edits = maxEdits(term)
        return when {
            word == term -> SCORE_TOKEN_EXACT
            word.startsWith(term) -> SCORE_TOKEN_PREFIX
            edits > 0 && distance(word, term, edits) <= edits -> SCORE_TOKEN_FUZZY
            else -> 0
        }
    }

    /** Spelling-tolerance budget by term length: under 4 chars none, under 8 one edit, else two. */
    fun maxEdits(word: String): Int = when {
        word.length < SHORT_TERM_LENGTH -> 0
        word.length < MEDIUM_TERM_LENGTH -> 1
        else -> 2
    }

    /** Bounded Levenshtein distance — returns [limit] + 1 as soon as the bound is exceeded. */
    fun distance(left: String, right: String, limit: Int): Int {
        var previous = IntArray(right.length + 1) { it }
        var current = IntArray(right.length + 1)
        var overflow = kotlin.math.abs(left.length - right.length) > limit
        var row = 1
        while (!overflow && row <= left.length) {
            current[0] = row
            for (j in 1..right.length) {
                val substitution = if (left[row - 1] == right[j - 1]) 0 else 1
                current[j] = minOf(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + substitution)
            }
            if (current.min() > limit) {
                overflow = true
            } else {
                val swap = previous
                previous = current
                current = swap
                row += 1
            }
        }
        return if (overflow) limit + 1 else previous[right.length]
    }

    private const val SCORE_EXACT = 110
    private const val SCORE_PHRASE = 100
    private const val SCORE_TOKEN_EXACT = 90
    private const val SCORE_TOKEN_PREFIX = 80
    private const val SCORE_TOKEN_FUZZY = 60
    private const val SHORT_TERM_LENGTH = 4
    private const val MEDIUM_TERM_LENGTH = 8
}
