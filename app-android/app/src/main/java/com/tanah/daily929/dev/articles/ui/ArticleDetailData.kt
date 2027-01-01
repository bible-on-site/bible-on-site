package com.tanah.daily929.dev.articles.ui

import com.tanah.daily929.dev.articles.ArticleRepository
import com.tanah.daily929.dev.network.GetStarterOperation


/** The article-data provision edge of the detail screen — starter headers plus the body-fetching repository. */
internal data class ArticleDetailData(
    val snapshot: GetStarterOperation.StarterSnapshot?,
    val repository: ArticleRepository,
    val perekSource: (Int) -> String? = { null },
    val lessonsVolume: Float = 1f,
)
