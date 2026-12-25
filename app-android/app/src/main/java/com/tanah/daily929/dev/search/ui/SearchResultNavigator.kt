package com.tanah.daily929.dev.search.ui

import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.search.ArticleSearchResult
import com.tanah.daily929.dev.search.AuthorSearchResult
import com.tanah.daily929.dev.search.NavigationSearchCatalog
import com.tanah.daily929.dev.search.PasukSearchResult
import com.tanah.daily929.dev.search.PerekSearchResult
import com.tanah.daily929.dev.search.PerushSearchResult
import com.tanah.daily929.dev.search.ScreenSearchResult
import com.tanah.daily929.dev.search.SearchResult
import com.tanah.daily929.dev.search.TanahpediaSearchResult

/**
 * Result-tap routing — the exact landing contract of the reference: pasuk and
 * perush hits land in the search-reader at their pasuk anchor, article hits
 * carry their article target, perek hits open the chapter, and screen hits
 * resolve their shell destination. The `@index` action is the one in-place
 * exception: it opens the perek picker instead of navigating.
 */
object SearchResultNavigator {

    /** The resolution of one result tap — either a shell route or the in-place picker action. */
    sealed class Resolution {
        /** Push this route. */
        data class Push(val route: ShellRoute) : Resolution()

        /** Open the perek picker — the `@index` destination contract. */
        data object OpenPerekPicker : Resolution()
    }

    /** Resolves [result] to its landing — the sealed result family makes every shape routable. */
    fun resolve(result: SearchResult): Resolution = when (result) {
        is ScreenSearchResult -> resolveScreen(result)
        is PerekSearchResult -> Resolution.Push(
            ShellRoute.PerekReader(ShellRoute.PerekReader.Kind.SEARCH, perekId = result.perekId),
        )
        is PasukSearchResult -> Resolution.Push(
            ShellRoute.PerekReader(
                ShellRoute.PerekReader.Kind.SEARCH,
                perekId = result.perekId,
                pasukNumber = result.pasukNumber,
            ),
        )
        is PerushSearchResult -> Resolution.Push(
            ShellRoute.PerekReader(
                ShellRoute.PerekReader.Kind.SEARCH,
                perekId = result.perekId,
                pasukNumber = result.pasukNumber,
            ),
        )
        is ArticleSearchResult -> Resolution.Push(
            ShellRoute.PerekReader(
                ShellRoute.PerekReader.Kind.SEARCH,
                perekId = result.perekId,
                articleId = result.articleId,
            ),
        )
        is AuthorSearchResult -> Resolution.Push(
            ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.AUTHORS),
        )
        is TanahpediaSearchResult -> Resolution.Push(
            ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.TANAHPEDIA),
        )
    }

    private fun resolveScreen(result: ScreenSearchResult): Resolution {
        val route = result.destination.route
        val destination = ShellRoute.ScaffoldDestination.entries.firstOrNull { it.routeName == route }
        return when {
            route == NavigationSearchCatalog.INDEX_ACTION -> Resolution.OpenPerekPicker
            destination != null -> Resolution.Push(ShellRoute.Scaffold(destination))
            else -> Resolution.Push(ShellRoute.Home)
        }
    }
}
