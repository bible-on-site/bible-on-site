package com.tanah.daily929.dev.articles.ui

import com.tanah.daily929.dev.articles.ArticleListPolicy
import com.tanah.daily929.dev.network.GetStarterOperation


/** The starter-backed data inputs of the article list — content snapshot, load state and learning dates. */
internal data class ArticleListData(
    val snapshot: GetStarterOperation.StarterSnapshot?,
    val loading: Boolean,
    val dates: List<ArticleListPolicy.LearningDate>,
)
