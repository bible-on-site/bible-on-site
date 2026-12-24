package com.tanah.daily929.dev.links

/**
 * The website link grammar the verified Android App Links carry:
 * `/929/{perekId}[/{articleId}]` with an optional pasuk anchor as
 * `?pasuk=N` or `#pasuk-N`. Port of the reference parser — the host is not
 * validated inside the parser because the platform intent filter already
 * constrains it. Tokenization is deliberately lenient: unicode (non-punycode)
 * hosts and malformed input degrade to no-target rather than throwing, and the
 * grammar only reads the path, query, and fragment.
 */
object AppLink {
    /** Website path prefix for perek/article pages. */
    const val PEREK_SECTION = "929"

    /** Highest valid perek id — the 929 program inventory. */
    const val LAST_PEREK_ID = 929

    /**
     * A parsed website link target: a perek, optionally an article within its
     * context, optionally a 1-based pasuk scroll anchor. Article targets drop
     * the anchor rather than carrying a dead field, exactly like the reference.
     */
    data class Target(
        /** Perek id 1-929. */
        val perekId: Int,
        /** Positive article id within the perek context, or null. */
        val articleId: Int? = null,
        /** 1-based pasuk scroll anchor — only meaningful without an article segment. */
        val pasukNumber: Int? = null,
    )

    /**
     * Parses a website URL such as `https://xn--febl3a.co.il/929/123` or
     * `https://xn--febl3a.com/929/123/456` into its target, or returns null
     * when the URL does not match the grammar.
     */
    fun parse(url: String?): Target? {
        val parts = url?.trim()
            ?.takeIf { it.isNotBlank() }
            ?.let { splitLenient(it) }
            ?: return null
        return parseTarget(parts)
    }

    private fun parseTarget(parts: UrlParts): Target? {
        val segments = parts.path.split('/').filter { it.isNotEmpty() }
        val inSection = segments.size >= 2 && segments[0] == PEREK_SECTION
        val perekId = if (inSection) segments[1].toIntOrNull()?.takeIf { it in 1..LAST_PEREK_ID } else null
        return perekId?.let { validPerek ->
            val articleId = segments.getOrNull(2)?.toIntOrNull()?.takeIf { it > 0 }
            val pasuk = if (articleId == null) parsePasukNumber(parts) else null
            Target(validPerek, articleId, pasuk)
        }
    }

    /** `?pasuk=N` (perush-page anchors) or `#pasuk-N` (perek-page anchors), 1-based; null when absent. */
    internal fun parsePasukNumber(parts: UrlParts): Int? {
        val fromQuery = parts.query?.split('&')?.firstNotNullOfOrNull { part ->
            part.takeIf { it.startsWith(PASUK_QUERY_PREFIX) }
                ?.substring(PASUK_QUERY_PREFIX.length)
                ?.toIntOrNull()
                ?.takeIf { it > 0 }
        }
        val fromFragment = parts.fragment
            ?.takeIf { it.startsWith(PASUK_FRAGMENT_PREFIX) }
            ?.substring(PASUK_FRAGMENT_PREFIX.length)
            ?.toIntOrNull()
            ?.takeIf { it > 0 }
        return fromQuery ?: fromFragment
    }

    /** Lenient URL decomposition into the three components the grammar reads. */
    internal data class UrlParts(
        /** Path component starting at the first `/` after the authority. */
        val path: String,
        /** Query without the leading `?`, or null. */
        val query: String?,
        /** Fragment without the leading `#`, or null. */
        val fragment: String?,
    )

    /**
     * Splits an absolute URL leniently: scheme, authority, then path/query/fragment.
     * Returns null when no scheme or no authority is present — the grammar only
     * handles absolute website URLs.
     */
    internal fun splitLenient(url: String): UrlParts? {
        val schemeEnd = url.indexOf("://")
        val afterAuthority = url.indexOf('/', startIndex = schemeEnd + AUTHORITY_MARKER_LENGTH)
        if (schemeEnd <= 0 || afterAuthority < 0) {
            return null
        }
        val remainder = url.substring(afterAuthority)
        val fragmentStart = remainder.indexOf('#')
        val withoutFragment = if (fragmentStart >= 0) remainder.substring(0, fragmentStart) else remainder
        val fragment = if (fragmentStart >= 0) remainder.substring(fragmentStart + 1) else null
        val queryStart = withoutFragment.indexOf('?')
        val path = if (queryStart >= 0) withoutFragment.substring(0, queryStart) else withoutFragment
        val query = if (queryStart >= 0) withoutFragment.substring(queryStart + 1) else null
        return UrlParts(path, query, fragment)
    }

    private const val PASUK_QUERY_PREFIX = "pasuk="
    private const val PASUK_FRAGMENT_PREFIX = "pasuk-"
    private const val AUTHORITY_MARKER_LENGTH = 3
}
