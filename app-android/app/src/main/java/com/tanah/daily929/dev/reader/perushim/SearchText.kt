package com.tanah.daily929.dev.reader.perushim

import java.text.Normalizer
import java.util.Locale

/** Shared Hebrew search normalization of the reference search/index pipeline. */
object SearchText {
    /**
     * NFD-normalizes, strips combining marks and every apostrophe/quote variant,
     * keeps letters/digits lowercased, and folds all other runs to one space.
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

    private val QUOTE_CHARS = setOf('\'', '"', '׳', '״', '‘', '’', '“', '”')
}
