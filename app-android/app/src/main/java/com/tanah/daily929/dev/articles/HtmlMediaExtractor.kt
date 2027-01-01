package com.tanah.daily929.dev.articles

/** The renderable kind of one ordered article fragment after media extraction. */
internal enum class ArticleSegmentKind {
    HTML,
    MEDIA,
    HORIZONTAL_RULE,
}

/** Audio/video identity carried by a media fragment. */
internal enum class ArticleMediaType {
    VIDEO,
    AUDIO,
}

/**
 * One ordered article fragment. HTML fragments keep their original bounded markup;
 * media fragments carry the resolved stream plus optional declarative metadata.
 */
internal data class ArticleContentSegment(
    val kind: ArticleSegmentKind,
    val html: String? = null,
    val mediaUrl: String? = null,
    val mediaType: ArticleMediaType? = null,
    val mimeType: String? = null,
    val posterUrl: String? = null,
)

/**
 * Splits article HTML at the audio/video elements that become native media surfaces.
 * This is the Android port of the MAUI `HtmlMediaExtractor` contract: only audio
 * and video elements qualify, a direct `src` wins over the first descendant
 * `source`, elements without a resolvable URL disappear, iframe embeds never
 * become media, and divider-only leftovers become native horizontal rules.
 */
internal object HtmlMediaExtractor {
    /** Returns the ordered mixed text/media segmentation of [html]. */
    fun extractSegments(html: String?): List<ArticleContentSegment> {
        if (html.isNullOrBlank()) return emptyList()
        val mediaElements = scanArticleMediaElements(html)
        return if (mediaElements.isEmpty()) {
            listOfNotNull(createNonMediaSegment(html.trim()))
        } else {
            buildMixedSegments(html, mediaElements)
        }
    }

    /** Whether [html] contains an audio or video opening tag, matching the reference fast path. */
    fun containsMedia(html: String?): Boolean {
        if (html.isNullOrBlank()) return false
        return html.contains("<video", ignoreCase = true) || html.contains("<audio", ignoreCase = true)
    }

    private fun buildMixedSegments(
        html: String,
        mediaElements: List<ArticleMediaElementScan>,
    ): List<ArticleContentSegment> {
        val segments = mutableListOf<ArticleContentSegment>()
        var cursor = 0
        for (element in mediaElements) {
            addNonMediaSegment(segments, html.substring(cursor, element.start))
            if (element.sourceUrl != null) {
                segments += ArticleContentSegment(
                    kind = ArticleSegmentKind.MEDIA,
                    mediaUrl = element.sourceUrl,
                    mediaType = element.type,
                    mimeType = element.mimeType,
                    posterUrl = element.posterUrl,
                )
            }
            cursor = element.endExclusive
        }
        addNonMediaSegment(segments, html.substring(cursor))
        return segments
    }

    private fun createNonMediaSegment(html: String): ArticleContentSegment? {
        if (html.isEmpty() || BR_ONLY.matches(html)) return null
        return if (isHorizontalRuleOnly(html)) {
            ArticleContentSegment(ArticleSegmentKind.HORIZONTAL_RULE)
        } else {
            ArticleContentSegment(ArticleSegmentKind.HTML, html = html)
        }
    }

    private fun addNonMediaSegment(segments: MutableList<ArticleContentSegment>, fragment: String) {
        createNonMediaSegment(fragment.trim())?.let(segments::add)
    }

    private val BR_ONLY = Regex("""<br\s*/?>""", RegexOption.IGNORE_CASE)
}

private fun isHorizontalRuleOnly(html: String): Boolean =
    html.contains("<hr", ignoreCase = true) && !IMAGE_TAG.containsMatchIn(html) && !hasRenderableText(html)

/**
 * Whether the managed text-run model would emit visible text for this fragment.
 * Skipped embedded content and comments do not count; entities are decoded first.
 */
private fun hasRenderableText(html: String): Boolean {
    var index = 0
    var found = false
    var scanning = true
    while (scanning && !found && index < html.length) {
        val tagStart = html.indexOf('<', index)
        if (tagStart < 0) {
            found = hasVisibleText(html.substring(index))
            scanning = false
        } else if (hasVisibleText(html.substring(index, tagStart))) {
            found = true
        } else {
            val commentEnd = htmlCommentEnd(html, tagStart)
            val tag = parseHtmlTagAt(html, tagStart)
            when {
                commentEnd != null -> index = commentEnd
                tag == null || !tag.terminated -> {
                    found = hasVisibleText(html.substring(tagStart))
                    scanning = false
                }
                skipsElementContent(tag) -> {
                    index = findHtmlElementEnd(html, tag.endExclusive, tag.name).endExclusive
                }
                !tag.closing && tag.name == "li" -> found = true
                else -> index = tag.endExclusive
            }
        }
    }
    return found
}

private fun skipsElementContent(tag: HtmlTagToken): Boolean {
    if (tag.closing || tag.selfClosing || tag.name in VOID_TAGS) return false
    return tag.name in SKIPPED_CONTENT_TAGS
}

private fun hasVisibleText(text: String): Boolean = decodeHtmlEntities(text).any {
    !it.isWhitespace() && !Character.isSpaceChar(it)
}

private val VOID_TAGS = setOf(
    "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr",
)
private val SKIPPED_CONTENT_TAGS = setOf(
    "script", "style", "noscript", "template", "head", "title", "meta", "link",
    "svg", "canvas", "iframe", "object", "embed", "button", "select", "textarea", "input",
)
private val IMAGE_TAG = Regex("""<img(?=[\s/>])""", RegexOption.IGNORE_CASE)
