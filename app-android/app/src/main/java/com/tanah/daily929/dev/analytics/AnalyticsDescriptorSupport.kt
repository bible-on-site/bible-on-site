package com.tanah.daily929.dev.analytics

/** Primitive normalization and validation operations shared by logical analytics descriptors. */
internal object AnalyticsDescriptorSupport {
    /** Builds a descriptor whose oversized or absent public path falls back to the stable page family. */
    fun create(
        name: String,
        screenType: String,
        path: String? = null,
        parameters: Map<String, Any>? = null,
    ) = AnalyticsScreen(
        name = clamp(name),
        screenClass = path?.takeIf { it.length <= AnalyticsScreens.MAX_VALUE_LENGTH } ?: screenType,
        parameters = parameters,
        screenType = screenType,
    )

    /** Canonical website path for valid one-based perek ids. */
    fun perekPath(perekId: Int?): String? =
        perekId?.takeIf { it in 1..LAST_CANONICAL_PEREK_ID }?.let { "/929/$it" }

    /** Canonical root/slug path; malformed, control and unsafe raw slugs never leave the app. */
    fun segmentPath(root: String, slug: String?, rawSlug: Boolean = false): String? {
        val invalidSlug = slug.isNullOrBlank() || slug == "." || slug == ".." || slug.any { it.isISOControl() }
        val unsafeRawSlug = rawSlug && slug?.any { it in RAW_SLUG_FORBIDDEN } == true
        if (invalidSlug || unsafeRawSlug) {
            return null
        }
        return "$root/${AnalyticsScreens.encodeUriComponent(slug)}"
    }

    /** RFC3986 unreserved set plus the JavaScript punctuation exceptions preserved by encodeURIComponent. */
    fun isUnreserved(code: Int): Boolean =
        code in 'A'.code..'Z'.code || code in 'a'.code..'z'.code || code in '0'.code..'9'.code ||
            code.toChar() in UNRESERVED_PUNCTUATION

    /** Article author paths omit both ASCII and Hebrew quote marks before browser encoding. */
    fun authorSlug(label: String?): String? = label
        ?.replace("\"", "")
        ?.replace("'", "")
        ?.replace("׳", "")
        ?.trim()

    /** Uses the fallback family label when metadata has not supplied a public label. */
    fun labelOrDefault(label: String?, fallback: String) =
        if (label.isNullOrBlank()) fallback else label

    /** "{idPrefix} {label}" when a readable label exists, else the bare prefix. */
    fun contentName(idPrefix: String, label: String?) =
        if (label.isNullOrBlank()) idPrefix else "$idPrefix $label"

    /** Clamps labels to the GA4 UTF-16 value cap without splitting a supplementary character. */
    fun clamp(value: String): String {
        if (value.length <= AnalyticsScreens.MAX_VALUE_LENGTH) return value
        val end = AnalyticsScreens.MAX_VALUE_LENGTH
        val splitsSupplementaryCharacter = value[end - 1].isHighSurrogate() && value[end].isLowSurrogate()
        return if (splitsSupplementaryCharacter) {
            value.substring(0, end - 1) + REPLACEMENT_CHARACTER
        } else {
            value.substring(0, end)
        }
    }

    /** Drops unset entries; clamps strings to the GA4 value limit. */
    fun params(vararg entries: Pair<String, Any?>): Map<String, Any> {
        val result = linkedMapOf<String, Any>()
        for ((key, value) in entries) {
            if (value == null || value is String && value.isBlank()) continue
            result[key] = if (value is String) clamp(value) else value
        }
        return result
    }
}

private const val UNRESERVED_PUNCTUATION = "-_.!~*'()"
private const val RAW_SLUG_FORBIDDEN = "/\\?#%"
private const val REPLACEMENT_CHARACTER = '�'
