package com.tanah.daily929.dev.articles.ui

import com.tanah.daily929.dev.navigation.ShellRoute

internal data class ArticleListActions(
    val back: (() -> Unit)?,
    val retry: () -> Unit,
    val openAuthor: (Int) -> Unit,
    val openDetail: (ShellRoute.ArticleDetail) -> Unit,
    val source: (Int) -> String?,
)
