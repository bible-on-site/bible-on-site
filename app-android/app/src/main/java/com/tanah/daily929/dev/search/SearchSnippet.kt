package com.tanah.daily929.dev.search

/**
 * Snippet extraction with match highlighting — the exact port of the
 * reference `SearchText.Snippet`. The output is bounded HTML whose only
 * markup is `<b>` around matched terms: exact query occurrences plus
 * word-level normalized/prefix/fuzzy matches, clipped to a window around the
 * first match with `...` ellipses. Text content is HTML-escaped for the
 * markup characters only; the reference additionally numeric-encodes
 * non-ASCII because its rendering label roundtrips through an HTML parser,
 * a transport detail this port's own renderer does not need.
 */
object SearchSnippet {
    /** One half-open match span in plain-text coordinates. */
    internal data class MatchSpan(val start: Int, val end: Int)

    /**
     * Highlights normalized and fuzzy matches while retaining original
     * vowels and safe HTML, exactly like the reference: exact query
     * occurrences are marked first, then word-level token matches that do
     * not overlap them, and the window clips twenty characters of context
     * around the first match.
     */
    fun snippet(text: String, query: String): String {
        val plain = SearchPlainText.extract(text)
        val matches = collectMatches(plain, query)
        if (matches.isEmpty()) {
            val end = minOf(plain.length, EMPTY_WINDOW_LENGTH)
            return renderWindow(plain, matches, 0, end)
        }
        val start = maxOf(0, matches.first().start - CONTEXT_PADDING)
        val end = minOf(plain.length, matches.first().end + CONTEXT_PADDING)
        return renderWindow(plain, matches, start, end)
    }

    /** Collects exact-substring then word-level match spans in ascending order. */
    internal fun collectMatches(plain: String, query: String): List<MatchSpan> {
        val matches = mutableListOf<MatchSpan>()
        val terms = SearchText.tokens(query)
        if (query.isNotEmpty()) {
            var offset = 0
            while (offset < plain.length) {
                val position = plain.indexOf(query, offset, ignoreCase = true)
                if (position < 0) {
                    break
                }
                matches.add(MatchSpan(position, position + query.length))
                offset = position + query.length
            }
        }
        collectWordMatches(plain, terms, matches)
        return matches.sortedBy { it.start }
    }

    private fun collectWordMatches(plain: String, terms: List<String>, matches: MutableList<MatchSpan>) {
        var wordStart = -1
        for (index in 0..plain.length) {
            val inWord = index < plain.length && isWordChar(plain[index])
            if (inWord && wordStart < 0) {
                wordStart = index
            }
            if (inWord || wordStart < 0) {
                continue
            }
            val word = SearchText.normalize(plain.substring(wordStart, index))
            val overlaps = matches.any { it.start < index && it.end > wordStart }
            if (!overlaps && terms.any { SearchText.tokenScore(word, it) > 0 }) {
                matches.add(MatchSpan(wordStart, index))
            }
            wordStart = -1
        }
    }

    private fun isWordChar(char: Char): Boolean =
        char.isLetterOrDigit() ||
            Character.getType(char) == Character.NON_SPACING_MARK.toInt() ||
            char == '\'' || char == '"' || char == '׳' || char == '״'

    private fun renderWindow(plain: String, matches: List<MatchSpan>, start: Int, end: Int): String {
        val result = StringBuilder(if (start > 0) "..." else "")
        var cursor = start
        for (match in matches) {
            if (match.end > end) {
                continue
            }
            result.append(escapeHtml(plain.substring(cursor, match.start)))
            result.append("<b>").append(escapeHtml(plain.substring(match.start, match.end))).append("</b>")
            cursor = match.end
        }
        result.append(escapeHtml(plain.substring(cursor, end)))
        if (end < plain.length) {
            result.append("...")
        }
        return result.toString()
    }

    /** Escapes exactly the markup-significant characters so the `<b>` contract never corrupts. */
    internal fun escapeHtml(text: String): String {
        if (text.none { it in ESCAPED_CHARS }) {
            return text
        }
        val result = StringBuilder(text.length)
        for (char in text) {
            when (char) {
                '&' -> result.append("&amp;")
                '<' -> result.append("&lt;")
                '>' -> result.append("&gt;")
                '"' -> result.append("&quot;")
                '\'' -> result.append("&#39;")
                else -> result.append(char)
            }
        }
        return result.toString()
    }

    private const val ESCAPED_CHARS = "&<>\"'"
    private const val CONTEXT_PADDING = 20
    private const val EMPTY_WINDOW_LENGTH = 50
}
