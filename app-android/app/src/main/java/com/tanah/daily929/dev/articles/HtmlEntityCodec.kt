package com.tanah.daily929.dev.articles

/** Decodes the small HTML entity vocabulary article attributes and text-boundary checks need. */
internal fun decodeHtmlEntities(value: String): String {
    if (!value.contains('&')) return value
    val decoded = StringBuilder(value.length)
    var index = 0
    while (index < value.length) {
        val amp = value.indexOf('&', index)
        if (amp < 0) {
            decoded.append(value, index, value.length)
            index = value.length
        } else {
            decoded.append(value, index, amp)
            index = appendDecodedEntity(value, amp, decoded)
        }
    }
    return decoded.toString()
}

private fun appendDecodedEntity(value: String, amp: Int, decoded: StringBuilder): Int {
    val semicolon = value.indexOf(';', amp + 1)
    if (semicolon < 0 || semicolon - amp > MAX_ENTITY_LENGTH) {
        decoded.append('&')
        return amp + 1
    }
    val entity = decodeEntity(value.substring(amp + 1, semicolon))
    if (entity == null) {
        decoded.append(value, amp, semicolon + 1)
    } else {
        decoded.append(entity)
    }
    return semicolon + 1
}

private fun decodeEntity(entity: String): String? = when {
    entity.startsWith("#x", ignoreCase = true) -> entity.drop(2).toIntOrNull(HEX_RADIX)?.let(::codePointString)
    entity.startsWith("#") -> entity.drop(1).toIntOrNull()?.let(::codePointString)
    else -> NAMED_ENTITIES[entity]
}

private fun codePointString(codePoint: Int): String? = try {
    String(Character.toChars(codePoint))
} catch (_: IllegalArgumentException) {
    null
}

private val NAMED_ENTITIES = mapOf(
    "amp" to "&",
    "apos" to "'",
    "gt" to ">",
    "lt" to "<",
    "nbsp" to "\u00A0",
    "quot" to "\"",
)
private const val MAX_ENTITY_LENGTH = 32
private const val HEX_RADIX = 16
