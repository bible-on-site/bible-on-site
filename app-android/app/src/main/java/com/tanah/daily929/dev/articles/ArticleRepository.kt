package com.tanah.daily929.dev.articles

import com.tanah.daily929.dev.network.ArticleByIdOperation.ArticleDetail
import com.tanah.daily929.dev.network.GraphQLOperationException
import java.io.IOException

internal class ArticleRepository(
    private val cache: ArticleContentCache,
    private val fetch: (Int) -> ArticleDetail?,
) {
    fun open(id: Int, revision: Int?, searchLanding: Boolean): ArticleDetail? {
        if (!searchLanding) cache.read(id, revision)?.let { return it }
        return try {
            fetch(id)?.takeIf { it.id == id }?.also { cache.write(it, revision) }
                ?: searchFallback(id, revision, searchLanding)
        } catch (failure: IOException) {
            searchFallback(id, revision, searchLanding) ?: throw failure
        } catch (failure: GraphQLOperationException) {
            searchFallback(id, revision, searchLanding) ?: throw failure
        }
    }

    private fun searchFallback(id: Int, revision: Int?, searchLanding: Boolean): ArticleDetail? =
        if (searchLanding) cache.read(id, revision) else null
}
