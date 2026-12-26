package com.tanah.daily929.dev.articles

import com.tanah.daily929.dev.network.ArticleByIdOperation.ArticleDetail

internal class ArticleRepository(
    private val cache: ArticleContentCache,
    private val fetch: (Int) -> ArticleDetail?,
) {
    fun open(id: Int, revision: Int?, searchLanding: Boolean): ArticleDetail? {
        if (!searchLanding) cache.read(id, revision)?.let { return it }
        return fetch(id)?.takeIf { it.id == id }?.also { cache.write(it, revision) }
    }
}
