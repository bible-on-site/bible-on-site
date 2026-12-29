package com.tanah.daily929.dev.articles.ui

internal data class ArticleDetailActions(
    val back: () -> Unit,
    val openAuthor: (Int) -> Unit,
    val openLink: (String) -> Unit,
    val wheelOverflow: ((Int) -> Boolean)? = null,
)
