package com.tanah.daily929.dev.articles

/** One quote-aware HTML tag token used by the article media scanner. */
internal data class HtmlTagToken(
    val start: Int,
    val endExclusive: Int,
    val name: String,
    val closing: Boolean,
    val terminated: Boolean,
    val selfClosing: Boolean,
    val raw: String,
)
