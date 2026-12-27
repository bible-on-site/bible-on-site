package com.tanah.daily929.dev.tanahpedia

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.reader.perushim.ContentLinkClassifier
import com.tanah.daily929.dev.reader.perushim.ContentLinkTarget
import com.tanah.daily929.dev.shell.ShellAdaptive
import com.tanah.daily929.dev.shell.ShellNavigator
import com.tanah.daily929.dev.shell.ShellState
import com.tanah.daily929.dev.shell.ShellWindowMetrics

internal val TANAH_PEDIA_ROUTE = ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.TANAHPEDIA)
internal fun ShellRoute.isTanahpedia() =
    this == TANAH_PEDIA_ROUTE || this is ShellRoute.TanahpediaCategory || this is ShellRoute.TanahpediaEntry

@Composable
internal fun rememberTanahpediaState(stack: List<ShellRoute>): TanahpediaState {
    val holder = rememberSaveableStateHolder()
    val categories = remember { PediaCategoryTrails() }
    val depths = stack.mapIndexedNotNull { index, route -> (index + 1).takeIf { route.isTanahpedia() } }.toSet()
    val retainedDepths = remember { mutableSetOf<Int>() }
    SideEffect {
        categories.retain(stack)
        (retainedDepths - depths).forEach(holder::removeState)
        retainedDepths.clear()
        retainedDepths.addAll(depths)
    }
    return TanahpediaState(holder, categories)
}

internal data class TanahpediaState(val saveable: SaveableStateHolder, val categories: PediaCategoryTrails)

internal data class TanahpediaShellContext(
    val state: ShellState,
    val navigator: ShellNavigator,
    val capsuleVisible: Boolean,
    val metrics: ShellWindowMetrics,
)

@Composable
internal fun TanahpediaDestination(
    route: ShellRoute,
    depth: Int,
    retained: TanahpediaState,
    shell: TanahpediaShellContext,
) {
    retained.saveable.SaveableStateProvider(depth) {
        val category = remember(depth, route) {
            (route as? ShellRoute.TanahpediaCategory)?.let { retained.categories.at(depth, it) }
        }
        TanahpediaContent(route, shell, category)
    }
}

@Composable
private fun TanahpediaContent(
    route: ShellRoute,
    shell: TanahpediaShellContext,
    categoryBrowsing: PediaCategoryBrowsing?,
) {
    val context = LocalContext.current
    val repository = remember(context.applicationContext) { createTanahpediaRepository(context) }
    var searchOpen by rememberSaveable { mutableStateOf(false) }
    if (searchOpen) DismissPediaSearchOnBack(shell.state, route) { searchOpen = false }
    val openEntry: (String) -> Unit = { slug ->
        val target = ShellRoute.TanahpediaEntry(slug)
        if (validPediaSlug(slug) && target != route) shell.navigator.pushUser(target)
    }
    val openLink: (String) -> Unit = { openPediaLink(context, shell.navigator, openEntry, it) }
    Box(
        Modifier.fillMaxSize().windowInsetsPadding(WindowInsets.safeDrawing)
            .padding(bottom = if (shell.capsuleVisible) 56.dp else 0.dp),
        contentAlignment = Alignment.TopCenter,
    ) {
        val modifier = Modifier.widthIn(max = ShellAdaptive.scaffoldContentMaxWidthDp(shell.metrics).dp).fillMaxWidth()
        val navigation = PediaNavigationActions(shell.navigator::pop, openEntry, openLink)
        when (route) {
            is ShellRoute.TanahpediaCategory -> TanahpediaCategoryScreen(
                browsing = checkNotNull(categoryBrowsing),
                repository = repository,
                navigation = navigation,
                search = PediaSearchVisibility(searchOpen) { searchOpen = it },
                modifier = modifier,
            )
            is ShellRoute.TanahpediaEntry -> TanahpediaEntryScreen(
                slug = route.uniqueName,
                repository = repository,
                actions = PediaEntryActions(
                    back = shell.navigator::pop,
                    openEntry = openEntry,
                    openLink = openLink,
                    source = { shell.state.catalog?.perekSource(it) },
                    openOccurrence = { target -> shell.navigator.pushUser(target.toReaderRoute()) },
                ),
                fontScale = shell.state.preferences?.articleFontFactor?.toFloat() ?: 1f,
                modifier = modifier,
            )
            else -> TanahpediaLandingScreen(repository, shell.navigator::pop, openEntry, { category ->
                shell.navigator.pushUser(ShellRoute.TanahpediaCategory(category.entityType, category.sub))
            }, modifier, searchOpen, { searchOpen = it })
        }
    }
}

@Composable
private fun DismissPediaSearchOnBack(state: ShellState, route: ShellRoute, onDismiss: () -> Unit) {
    DisposableEffect(state, route) {
        val dismiss = {
            (state.navigationModel.currentRoute() == route).also { if (it) onDismiss() }
        }
        state.dismissTanahpediaSearch = dismiss
        onDispose {
            if (state.dismissTanahpediaSearch === dismiss) state.dismissTanahpediaSearch = null
        }
    }
}

private fun openPediaLink(context: Context, navigator: ShellNavigator, openEntry: (String) -> Unit, href: String) {
    when (val target = ContentLinkClassifier.classify(href)) {
        is ContentLinkTarget.PediaEntry -> pediaSlug(target.href)?.let(openEntry)
        is ContentLinkTarget.Perek -> navigator.openContentTarget(target.target)
        null -> Unit
        else -> try {
            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(target.href)))
        } catch (_: ActivityNotFoundException) {
            android.util.Log.w("Tanahpedia", "No browser activity")
        }
    }
}
