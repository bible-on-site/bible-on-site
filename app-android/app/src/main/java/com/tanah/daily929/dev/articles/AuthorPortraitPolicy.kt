package com.tanah.daily929.dev.articles

internal object AuthorPortraitPolicy {
    fun url(assetsBaseUrl: String, authorId: Int): String =
        "${assetsBaseUrl.trimEnd('/')}/authors/high-res/$authorId.jpg"

    fun initials(name: String): String = name.trim().split(Regex("\\s+"))
        .dropWhile { word -> word.filter(Char::isLetter) in honorifics }
        .mapNotNull { word -> word.firstOrNull(Char::isLetter) }
        .take(2)
        .joinToString("")
        .ifEmpty { "?" }

    private val honorifics = setOf("הרב", "רב", "רבי", "דר", "פרופ", "ר")
}
