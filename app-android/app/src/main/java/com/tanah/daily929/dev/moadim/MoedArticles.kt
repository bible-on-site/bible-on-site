package com.tanah.daily929.dev.moadim

import com.tanah.daily929.dev.network.GetStarterOperation

/** Resolves the server-published moed article union against the starter article headers. */
internal fun resolveMoedArticles(
    moed: Moed?,
    snapshot: GetStarterOperation.StarterSnapshot?,
): List<GetStarterOperation.StarterArticle> {
    val byId = snapshot?.articles.orEmpty().associateBy { it.id }
    return moed?.articleIds().orEmpty().mapNotNull(byId::get)
}
