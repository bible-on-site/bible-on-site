package com.tanah.daily929.dev.reader.illustrations

/** Caption text with the character ranges to render bold. */
internal data class GalleryCaption(val text: String, val bold: List<IntRange>)

private val emphasis = Regex("""\*\*([^*]+)\*\*""")

/** Only `**emphasis**` is interpreted; the credit stays a plain suffix. */
internal fun galleryCaption(caption: String, captionMarkdown: String?, credit: String?): GalleryCaption {
    val source = captionMarkdown?.takeUnless { it.isEmpty() } ?: caption
    val text = StringBuilder()
    val bold = mutableListOf<IntRange>()
    var position = 0
    for (match in emphasis.findAll(source)) {
        text.append(source, position, match.range.first)
        val start = text.length
        text.append(match.groupValues[1])
        bold.add(start until text.length)
        position = match.range.last + 1
    }
    text.append(source, position, source.length)
    if (!credit.isNullOrBlank()) text.append(" · ").append(credit)
    return GalleryCaption(text.toString(), bold)
}
