package com.tanah.daily929.dev.reader.perushim

import com.tanah.daily929.dev.links.AppLink
import java.net.IDN
import java.net.URI

/** Classification of one HTML link inside commentary content. */
sealed interface ContentLinkTarget {
    /** Original href after site-relative resolution. */
    val href: String

    /** `/929/{perek}` website link routed through the native reader. */
    data class Perek(
        /** Parsed perek/article/pasuk target. */
        val target: AppLink.Target,
        override val href: String,
    ) : ContentLinkTarget

    /** `/pedia/{slug}` link; the native Tanahpedia surface is outside this slice, so it opens in browser. */
    data class PediaEntry(override val href: String) : ContentLinkTarget

    /** Another page of the app's own website; opens externally without an external-site warning. */
    data class SitePage(override val href: String) : ContentLinkTarget

    /** Non-site absolute URL opened by the platform browser. */
    data class External(override val href: String) : ContentLinkTarget
}

/** Pure conservative link classifier of commentary HTML; malformed or `file:` links never navigate. */
object ContentLinkClassifier {
    private const val SITE_ORIGIN = "https://xn--febl3a.co.il"
    private val SITE_HOSTS = setOf(
        "xn--febl3a.co.il",
        "www.xn--febl3a.co.il",
        "xn--febl3a.com",
        "www.xn--febl3a.com",
    )

    /** Classifies [rawHref]; null means malformed or forbidden and must not navigate. */
    fun classify(rawHref: String): ContentLinkTarget? {
        val resolved = resolveSiteRelative(rawHref.trim())
        val uri = resolved?.let(::parseUri)
        return when {
            resolved == null || uri == null -> null
            uri.scheme?.lowercase() !in setOf("http", "https") -> null
            else -> classifyResolved(resolved, uri)
        }
    }

    private fun classifyResolved(resolved: String, uri: URI): ContentLinkTarget? {
        val host = asciiHost(uri) ?: return null
        val perekTarget = AppLink.parse(resolved)
        return when {
            host !in SITE_HOSTS -> ContentLinkTarget.External(resolved)
            perekTarget != null -> ContentLinkTarget.Perek(perekTarget, resolved)
            isPediaPath(uri.path.orEmpty()) -> ContentLinkTarget.PediaEntry(resolved)
            else -> ContentLinkTarget.SitePage(resolved)
        }
    }

    private fun isPediaPath(path: String): Boolean =
        path.startsWith("/pedia/") && path.removePrefix("/pedia/").isNotBlank()

    private fun resolveSiteRelative(rawHref: String): String? = when {
        rawHref.isBlank() -> null
        rawHref.startsWith("//") -> null
        rawHref.startsWith("/") -> SITE_ORIGIN + rawHref
        else -> rawHref
    }

    private fun asciiHost(uri: URI): String? {
        val authority = uri.rawAuthority?.substringAfterLast('@') ?: return null
        val host = if (authority.startsWith("[")) {
            authority.substringAfter('[').substringBefore(']')
        } else {
            authority.substringBefore(':')
        }
        return host.takeIf { it.isNotBlank() }?.let { candidate ->
            runCatching { IDN.toASCII(candidate).lowercase() }.getOrNull()
        }
    }

    private fun parseUri(url: String): URI? = runCatching { URI(url) }.getOrNull()
}
