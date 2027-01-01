package com.tanah.daily929.dev.articles

/** The source span and declarative metadata of one audio/video element. */
internal data class ArticleMediaElementScan(
    val start: Int,
    val endExclusive: Int,
    val type: ArticleMediaType,
    val sourceUrl: String?,
    val mimeType: String?,
    val posterUrl: String?,
)

/** The end of one element, distinguishing the full close from the child-content boundary. */
internal data class HtmlElementEnd(
    val endExclusive: Int,
    val contentEnd: Int,
)

/** Scans article HTML for audio/video elements without treating raw script/style/iframe text as markup. */
internal fun scanArticleMediaElements(html: String): List<ArticleMediaElementScan> {
    val elements = mutableListOf<ArticleMediaElementScan>()
    var index = 0
    var scanning = true
    while (scanning && index < html.length) {
        val tag = nextHtmlTag(html, index)
        if (tag == null) {
            scanning = false
        } else if (isRawTextOpen(tag)) {
            index = findHtmlElementEnd(html, tag.endExclusive, tag.name, nestSameName = false).endExclusive
        } else if (!tag.closing && isMediaTag(tag.name)) {
            val end = mediaElementEnd(html, tag)
            val contentEnd = end.contentEnd.coerceAtLeast(tag.endExclusive)
            elements += articleMediaElement(html, tag, html.substring(tag.endExclusive, contentEnd), end.endExclusive)
            index = end.endExclusive
        } else {
            index = tag.endExclusive
        }
    }
    return elements
}

private fun articleMediaElement(
    html: String,
    tag: HtmlTagToken,
    innerHtml: String,
    endExclusive: Int,
): ArticleMediaElementScan {
    val attributes = parseHtmlAttributes(tag.raw, tag.name)
    val directSource = attributes["src"].orEmpty()
    val source = if (directSource.isEmpty()) firstSourceAttributes(innerHtml) else null
    val sourceUrl = if (directSource.isNotBlank()) {
        directSource
    } else {
        source?.get("src")?.takeIf { it.isNotBlank() }
    }
    val mimeType = if (directSource.isNotBlank()) {
        attributes["type"]?.takeIf { it.isNotBlank() }
    } else {
        source?.get("type")?.takeIf { it.isNotBlank() }
    }
    return ArticleMediaElementScan(
        start = tag.start,
        endExclusive = endExclusive.coerceAtMost(html.length),
        type = if (tag.name == "video") ArticleMediaType.VIDEO else ArticleMediaType.AUDIO,
        sourceUrl = sourceUrl,
        mimeType = mimeType,
        posterUrl = attributes["poster"]?.takeIf { it.isNotBlank() },
    )
}

private fun firstSourceAttributes(html: String): Map<String, String>? {
    var index = 0
    var result: Map<String, String>? = null
    var scanning = true
    while (scanning && index < html.length) {
        val tag = nextHtmlTag(html, index)
        if (tag == null) {
            scanning = false
        } else if (isRawTextOpen(tag)) {
            index = findHtmlElementEnd(html, tag.endExclusive, tag.name, nestSameName = false).endExclusive
        } else if (!tag.closing && tag.name == "source") {
            result = parseHtmlAttributes(tag.raw, tag.name)
            scanning = false
        } else {
            index = tag.endExclusive
        }
    }
    return result
}

private fun mediaElementEnd(html: String, tag: HtmlTagToken): HtmlElementEnd = if (tag.selfClosing) {
    HtmlElementEnd(tag.endExclusive, tag.endExclusive)
} else {
    findHtmlElementEnd(html, tag.endExclusive, tag.name)
}

/** Finds the matching close of [name]; raw-text callers disable nested same-name accounting. */
internal fun findHtmlElementEnd(html: String, start: Int, name: String, nestSameName: Boolean = true): HtmlElementEnd {
    var depth = 1
    var index = start
    var result = HtmlElementEnd(endExclusive = html.length, contentEnd = html.length)
    var scanning = true
    while (scanning && index < html.length) {
        val tag = nextHtmlTag(html, index)
        if (tag == null) {
            scanning = false
        } else {
            if (tag.name == name) {
                depth += when {
                    tag.closing -> -1
                    tag.selfClosing || !nestSameName -> 0
                    else -> 1
                }
                if (depth == 0) {
                    result = HtmlElementEnd(endExclusive = tag.endExclusive, contentEnd = tag.start)
                    scanning = false
                }
            }
            index = tag.endExclusive
        }
    }
    return result
}

private fun isMediaTag(name: String): Boolean = name == "video" || name == "audio"

private fun isRawTextOpen(tag: HtmlTagToken): Boolean =
    !tag.closing && tag.name in RAW_TEXT_TAGS && !tag.selfClosing

private val RAW_TEXT_TAGS = setOf("script", "style", "iframe")
