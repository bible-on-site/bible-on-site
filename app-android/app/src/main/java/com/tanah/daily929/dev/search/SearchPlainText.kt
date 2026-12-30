package com.tanah.daily929.dev.search

import java.util.Locale

/**
 * HTML-to-plain-text extraction of the reference `SearchText.PlainText` —
 * the exact semantics the delivered-index pipeline (`search_text.rs`) and the
 * website normalizer share, so every port emits identical plain text for the
 * same HTML. Script/style content is dropped, every block-element boundary
 * emits one deduplicated space, and entities are de-entitized. The corpus
 * HTML is the pipeline's bounded trusted subset (inline emphasis, `br`, rare
 * tables), so a streaming scan reproduces the reference parse without a full
 * HTML engine.
 */
object SearchPlainText {
    /**
     * Block-level elements shared with the reference implementation, the
     * website normalizer and the delivered-index builder: every block tag —
     * open or close — is a word break, so all ports emit the same plain
     * text for the same HTML.
     */
    private val BLOCK_TAG_NAMES = setOf(
        "br", "p", "div", "li", "tr", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6",
        "ul", "ol", "table", "blockquote", "section", "article", "header", "footer", "hr",
    )

    /**
     * Extracts plain text exactly like the reference: script/style content is
     * dropped, every block-element boundary emits one deduplicated space, and
     * entities are de-entitized. The corpus HTML is the pipeline's bounded
     * trusted subset (inline emphasis, `br`, rare tables), so a streaming
     * scan reproduces the reference parse without a full HTML engine.
     */
    fun extract(html: String): String {
        if (!html.contains('<')) {
            return deEntitize(html)
        }
        val builder = StringBuilder(html.length)
        var cursor = 0
        while (cursor < html.length) {
            val open = html.indexOf('<', cursor)
            if (open < 0) {
                builder.append(html.substring(cursor))
                cursor = html.length
            } else {
                builder.append(html.substring(cursor, open))
                val close = html.indexOf('>', open)
                if (close < 0) {
                    cursor = html.length
                } else {
                    cursor = consumeTag(html, open, close, builder)
                }
            }
        }
        return deEntitize(builder.toString()).trim()
    }

    /**
     * One tag step of the extraction scan — returns the cursor after the tag,
     * skipping suppressed element bodies exactly like the reference parse.
     */
    private fun consumeTag(html: String, open: Int, close: Int, builder: StringBuilder): Int {
        val tag = html.substring(open + 1, close)
        val closing = tag.startsWith("/")
        val tagName = scanTagName(tag)
        if ((tagName == "script" || tagName == "style") && !closing) {
            // Suppressed elements never nest in the bounded corpus: skip to
            // the matching close tag and resume after it. An unterminated
            // suppression swallows the remainder, matching the reference's
            // node removal which would drop the whole element.
            val closeTag = indexOfCloseTag(html, tagName, close + 1)
            return if (closeTag < 0) {
                html.length
            } else {
                val tagEnd = html.indexOf('>', closeTag)
                if (tagEnd < 0) html.length else tagEnd + 1
            }
        }
        if (tagName in BLOCK_TAG_NAMES) {
            appendBlockBreak(builder)
        }
        return close + 1
    }

    private fun indexOfCloseTag(html: String, tagName: String, fromIndex: Int): Int {
        val needle = "</$tagName"
        var cursor = fromIndex
        var found = -1
        while (cursor < html.length && found < 0) {
            val position = html.indexOf('<', cursor)
            if (position < 0) {
                cursor = html.length
            } else if (html.regionMatches(position, needle, 0, needle.length, ignoreCase = true)) {
                found = position
            } else {
                cursor = position + 1
            }
        }
        return found
    }

    private fun scanTagName(tag: String): String {
        var start = 0
        if (tag.startsWith("/")) {
            start = 1
        }
        var end = start
        while (end < tag.length && (tag[end].isLetterOrDigit())) {
            end += 1
        }
        return tag.substring(start, end).lowercase(Locale.ROOT)
    }

    private fun appendBlockBreak(builder: StringBuilder) {
        if (builder.isNotEmpty() && builder.last() != ' ') {
            builder.append(' ')
        }
    }

    /**
     * De-entitizes numeric entities fully and the core named set. The corpus
     * scan measured no named entities in practice; Latin-1 letters beyond
     * this set remain encoded, which normalization folds harmlessly because
     * they are not Hebrew search content.
     */
    internal fun deEntitize(text: String): String {
        if (!text.contains('&')) {
            return text
        }
        val result = StringBuilder(text.length)
        var cursor = 0
        while (cursor < text.length) {
            val amp = text.indexOf('&', cursor)
            if (amp < 0) {
                result.append(text.substring(cursor))
                cursor = text.length
            } else {
                result.append(text.substring(cursor, amp))
                val semicolon = text.indexOf(';', amp)
                val decoded = if (semicolon < 0 || semicolon - amp > MAX_ENTITY_LENGTH) {
                    null
                } else {
                    decodeEntity(text.substring(amp + 1, semicolon))
                }
                if (decoded != null) {
                    result.append(decoded)
                    cursor = semicolon + 1
                } else {
                    result.append('&')
                    cursor = amp + 1
                }
            }
        }
        return result.toString()
    }

    private fun decodeEntity(entity: String): String? = when {
        entity.startsWith("#x") || entity.startsWith("#X") ->
            entity.substring(2).toIntOrNull(HEX_RADIX)?.let { codePointToString(it) }
        entity.startsWith("#") ->
            entity.substring(1).toIntOrNull()?.let { codePointToString(it) }
        else -> NAMED_ENTITIES[entity]
    }

    private fun codePointToString(codePoint: Int): String? =
        if (codePoint in 0..MAX_CODE_POINT) String(Character.toChars(codePoint)) else null

    private val NAMED_ENTITIES = mapOf(
        "amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "apos" to "'",
        "nbsp" to " ", "ndash" to "–", "mdash" to "—", "hellip" to "…",
        "lsquo" to "‘", "rsquo" to "’", "ldquo" to "“", "rdquo" to "”",
        "times" to "×", "divide" to "÷", "minus" to "−", "plusmn" to "±",
        "deg" to "°", "micro" to "µ", "para" to "¶", "sect" to "§",
        "copy" to "©", "reg" to "®", "trade" to "™", "bull" to "•",
        "dagger" to "†", "Dagger" to "‡", "permil" to "‰", "prime" to "′",
        "Prime" to "″", "frasl" to "⁄", "euro" to "€", "cent" to "¢",
    )

    private const val MAX_ENTITY_LENGTH = 10

    /** Hexadecimal radix of `&#x` numeric entities. */
    private const val HEX_RADIX = 16

    /** The Unicode ceiling of a decodable code point. */
    private const val MAX_CODE_POINT = 0x10FFFF

}
