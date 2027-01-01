package com.tanah.daily929.dev.articles

private data class HtmlAttributeToken(
    val name: String,
    val value: String,
    val endExclusive: Int,
)

private data class HtmlAttributeValue(
    val value: String,
    val endExclusive: Int,
)

/** Parses quoted, single-quoted, unquoted and valueless attributes from a complete opening tag. */
internal fun parseHtmlAttributes(rawTag: String, tagName: String): Map<String, String> {
    val attributes = linkedMapOf<String, String>()
    val end = rawTag.length - 1
    var index = 1 + tagName.length
    var scanning = true
    while (scanning && index < end) {
        index = skipAttributeSeparators(rawTag, index, end)
        if (index >= end) {
            scanning = false
        } else {
            val token = parseHtmlAttributeToken(rawTag, index, end)
            if (token.endExclusive <= index) {
                scanning = false
            } else {
                if (token.name.isNotEmpty()) attributes[token.name] = decodeHtmlEntities(token.value)
                index = token.endExclusive
            }
        }
    }
    return attributes
}

private fun skipAttributeSeparators(rawTag: String, start: Int, end: Int): Int {
    var index = start
    var skipping = true
    while (skipping && index < end) {
        val char = rawTag[index]
        if (char.isHtmlTagWhitespace() || char == '/') {
            index += 1
        } else {
            skipping = false
        }
    }
    return index
}

private fun parseHtmlAttributeToken(rawTag: String, start: Int, end: Int): HtmlAttributeToken {
    val nameEnd = scanAttributeNameEnd(rawTag, start, end)
    val name = rawTag.substring(start, nameEnd).lowercase()
    var index = nameEnd
    while (index < end && rawTag[index].isHtmlTagWhitespace()) index += 1
    var value = ""
    if (index < end && rawTag[index] == '=') {
        index += 1
        while (index < end && rawTag[index].isHtmlTagWhitespace()) index += 1
        val parsed = parseHtmlAttributeValue(rawTag, index, end)
        value = parsed.value
        index = parsed.endExclusive
    }
    return HtmlAttributeToken(name, value, index)
}

private fun scanAttributeNameEnd(rawTag: String, start: Int, end: Int): Int {
    var index = start
    while (index < end && !rawTag[index].isAttributeNameTerminator()) index += 1
    return index
}

private fun parseHtmlAttributeValue(rawTag: String, start: Int, end: Int): HtmlAttributeValue {
    return if (start >= end) {
        HtmlAttributeValue("", end)
    } else if (rawTag[start] == '"' || rawTag[start] == '\'') {
        parseQuotedAttributeValue(rawTag, start, end)
    } else {
        parseUnquotedAttributeValue(rawTag, start, end)
    }
}

private fun parseQuotedAttributeValue(rawTag: String, start: Int, end: Int): HtmlAttributeValue {
    val quote = rawTag[start]
    var index = start + 1
    while (index < end && rawTag[index] != quote) index += 1
    val valueEnd = index.coerceAtMost(end)
    val next = if (index < end) index + 1 else end
    return HtmlAttributeValue(rawTag.substring(start + 1, valueEnd), next)
}

private fun parseUnquotedAttributeValue(rawTag: String, start: Int, end: Int): HtmlAttributeValue {
    var index = start
    while (index < end && !rawTag[index].isHtmlTagWhitespace()) index += 1
    return HtmlAttributeValue(rawTag.substring(start, index), index)
}

private fun Char.isAttributeNameTerminator(): Boolean = isHtmlTagWhitespace() || this == '=' || this == '/'
