package com.tanah.daily929.dev.articles

private data class HtmlTagOpening(
    val index: Int,
    val closing: Boolean,
    val name: String,
)

private data class HtmlTagTerminator(
    val endExclusive: Int,
    val terminated: Boolean,
)

/** Finds the next terminated tag token at or after [start], skipping HTML comments. */
internal fun nextHtmlTag(html: String, start: Int): HtmlTagToken? {
    var index = start
    var result: HtmlTagToken? = null
    var scanning = true
    while (scanning && index < html.length) {
        val tagStart = html.indexOf('<', index)
        if (tagStart < 0) {
            scanning = false
        } else {
            val commentEnd = htmlCommentEnd(html, tagStart)
            val tag = parseHtmlTagAt(html, tagStart)
            when {
                commentEnd != null -> index = commentEnd
                tag != null && tag.terminated -> {
                    result = tag
                    scanning = false
                }
                else -> index = tagStart + 1
            }
        }
    }
    return result
}

/** Parses the tag beginning exactly at [start], or null when the angle bracket is literal text. */
internal fun parseHtmlTagAt(html: String, start: Int): HtmlTagToken? {
    val opening = scanTagOpening(html, start, html.length)
    return opening?.let {
        val terminator = scanTagTerminator(html, it.index, html.length)
        val rawEnd = if (terminator.terminated) terminator.endExclusive else html.length
        val raw = html.substring(start, rawEnd)
        val inside = raw.removeSuffix(">").trimEnd()
        HtmlTagToken(
            start = start,
            endExclusive = rawEnd,
            name = it.name,
            closing = it.closing,
            terminated = terminator.terminated,
            selfClosing = !it.closing && inside.endsWith('/'),
            raw = raw,
        )
    }
}

/** Returns the end of a comment opening at [start], or null when [start] is not a comment. */
internal fun htmlCommentEnd(html: String, start: Int): Int? = if (!html.startsWith("<!--", start)) {
    null
} else {
    val close = html.indexOf("-->", start + COMMENT_OPEN_LENGTH)
    if (close < 0) html.length else close + COMMENT_CLOSE_LENGTH
}

private fun scanTagOpening(html: String, start: Int, end: Int): HtmlTagOpening? {
    var index = start + 1
    val closing = index < end && html[index] == '/'
    if (closing) index += 1
    val valid = index < end && html[index].isAsciiLetter()
    val nameStart = index
    while (valid && index < end && html[index].isTagNameChar()) index += 1
    return if (valid) {
        HtmlTagOpening(index, closing, html.substring(nameStart, index).lowercase())
    } else {
        null
    }
}

private fun scanTagTerminator(html: String, start: Int, end: Int): HtmlTagTerminator {
    var index = start
    var quote = '\u0000'
    var terminated = false
    while (index < end && !terminated) {
        val char = html[index]
        if (quote != '\u0000') {
            if (char == quote) quote = '\u0000'
        } else if (char == '"' || char == '\'') {
            quote = char
        } else if (char == '>') {
            terminated = true
        }
        index += 1
    }
    return HtmlTagTerminator(index, terminated)
}

internal fun Char.isAsciiLetter(): Boolean = this in 'a'..'z' || this in 'A'..'Z'

private fun Char.isTagNameChar(): Boolean = isAsciiLetter() || this in '0'..'9'

internal fun Char.isHtmlTagWhitespace(): Boolean =
    this == ' ' || this == '\t' || this == '\n' || this == '\u000C' || this == '\r'

private const val COMMENT_OPEN_LENGTH = 4
private const val COMMENT_CLOSE_LENGTH = 3
