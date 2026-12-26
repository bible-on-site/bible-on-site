package com.tanah.daily929.dev.search.ui

import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.search.ArticleSearchResult
import com.tanah.daily929.dev.search.AuthorSearchResult
import com.tanah.daily929.dev.search.PasukSearchResult
import com.tanah.daily929.dev.search.PerekSearchResult
import com.tanah.daily929.dev.search.PerushSearchResult
import com.tanah.daily929.dev.search.ScreenSearchResult
import com.tanah.daily929.dev.search.SearchResult
import com.tanah.daily929.dev.search.TanahpediaSearchResult
import com.tanah.daily929.dev.reader.ui.ReaderLandingTarget

/**
 * Result-tap routing. Reader kinds are exact: pasuk and perush hits land in
 * the search reader at their pasuk anchor, perek hits open the chapter, and
 * screen hits resolve their shell destination. The `@index` action is the
 * one in-place exception: it opens the cascading perek picker instead of
 * navigating.
 *
 * Dynamic-content surfaces are still scaffold destinations in this rewrite
 * slice. Article hits therefore preserve their canonical article target on
 * the reader route, while author and Tanahpedia hits open their owning
 * scaffold without yet consuming author/entry identity. That degradation is
 * deliberate and documented here so it cannot be mistaken for completed
 * dynamic-content parity; the concrete result objects retain the exact
 * identifiers the author/article/Tanahpedia slices must consume.
 */
object SearchResultNavigator {

    /** The resolution of one result tap — either a shell route or the in-place picker action. */
    sealed class Resolution {
        /** Push this route, optionally carrying the exact in-memory perush landing of the reference result object. */
        data class Push(
            val route: ShellRoute,
            val perushLanding: ReaderLandingTarget.Perush? = null,
        ) : Resolution()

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
            route = ShellRoute.PerekReader(
                ShellRoute.PerekReader.Kind.SEARCH,
                perekId = result.perekId,
                pasukNumber = result.pasukNumber,
            ),
            perushLanding = ReaderLandingTarget.Perush(
                pasukNumber = result.pasukNumber,
                perushId = result.perushId,
                noteText = result.noteText,
                noteIdx = result.noteIdx,
                searchPhrase = result.searchPhrase,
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

    private fun resolveScreen(result: ScreenSearchResult): Resolution = when (val route = result.route) {
        null -> Resolution.OpenPerekPicker
        else -> Resolution.Push(route)
    }
}
