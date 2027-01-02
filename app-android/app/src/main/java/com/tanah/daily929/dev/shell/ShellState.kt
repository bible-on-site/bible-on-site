package com.tanah.daily929.dev.shell

import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.catalog.PerekSchedule
import com.tanah.daily929.dev.navigation.NavigationGate
import com.tanah.daily929.dev.navigation.PendingAppLinkChannel
import com.tanah.daily929.dev.navigation.ShellNavigationModel
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.preferences.AppPreferences
import com.tanah.daily929.dev.preferences.PreferenceKeyValueStore
import com.tanah.daily929.dev.reader.perushim.AndroidPerushimEnvironment
import com.tanah.daily929.dev.recitation.AndroidRecitationEnvironment
import com.tanah.daily929.dev.recitation.RecitationSessionSnapshot
import com.tanah.daily929.dev.search.AndroidSearchEnvironment
import com.tanah.daily929.dev.shell.calendar.LearningCalendarState
import com.tanah.daily929.dev.shell.home.FeaturedCardUiState
import com.tanah.daily929.dev.shell.parasha.ParashaScrollState
import com.tanah.daily929.dev.shell.preferences.PerushimPackInteraction
import com.tanah.daily929.dev.startup.StarterSnapshotCache

/**
 * Mutable shell runtime state shared by the shell's collaborators. Navigation
 * and startup behavior still live in their pure collaborators; Compose
 * snapshot state makes this holder the single rendered truth without
 * reintroducing imperative view swapping.
 */
internal class ShellState(val preferenceStore: PreferenceKeyValueStore) {
    /** The navigation back-stack state machine. */
    val navigationModel = ShellNavigationModel()

    /** The navigation input gate — absorb user repeats, queue dependent navigation. */
    val gate = NavigationGate()

    /** The deep-link pending-target channel. */
    val linkChannel = PendingAppLinkChannel()

    /** The validated catalog once startup resolves it, null while unavailable. */
    var catalog by mutableStateOf<PerekCatalog?>(null)

    /** The resolved schedule once startup resolves it, null while unavailable. */
    var schedule by mutableStateOf<PerekSchedule?>(null)

    /** The learning calendar's view, kept while its route stays on the stack. */
    var learningCalendar = LearningCalendarState()

    internal val bookmarkVisitScroll = mutableMapOf<Int, LazyListState>()
    var bookmarksScroll: LazyListState? = null
    var parashaScroll = ParashaScrollState()

    /** Durable preferences once startup loads them. */
    var preferences by mutableStateOf<AppPreferences?>(null)

    /** Shell-scoped perushim services shared by reader appearances and preferences. */
    var perushimEnvironment: AndroidPerushimEnvironment? = null

    /** Installed recordings shared by the reader and preferences. */
    var recitationEnvironment: AndroidRecitationEnvironment? = null
    var recitationRestore: RecitationSessionSnapshot? = null

    /** Shell-scoped search services shared by the unified search surface. */
    var searchEnvironment: AndroidSearchEnvironment? = null

    /** The preferences pack row's shell-lifetime interaction owner. */
    var perushimPackInteraction: PerushimPackInteraction? = null

    /** One-shot request carried from the reader sheet into the preferences pack row. */
    var perushimDownloadRequested = false

    /** Reader interaction handoff restored by construction and refreshed before each native-surface replacement. */
    var readerInteractionRestore: ReaderInteractionRestore? = null

    /** One-shot exact perush landing carried by a search-result push, consumed by the next reader construction. */
    var pendingSearchReaderPerushLanding: com.tanah.daily929.dev.reader.ui.ReaderLandingTarget.Perush? = null

    /** The offline starter snapshot when a valid cache exists. */
    var starterSnapshot by mutableStateOf<StarterSnapshotCache.StarterSnapshot?>(null)

    var articleStarterLoading by mutableStateOf(false)
    var dismissTanahpediaSearch: (() -> Boolean)? = null
    var dismissParashaSelection: (() -> Boolean)? = null
    var dismissMoedArticles: (() -> Boolean)? = null
    var readerArticlesOpen = false
    var articleFeature: ShellArticles? = null

    /** Whether startup completed — the shell renders loading until it does. */
    var startupComplete by mutableStateOf(false)

    /** Whether a restored session must rehydrate without showing loading again. */
    var suppressStartupLoading by mutableStateOf(false)

    /** Render version incremented by the navigator whenever the active route rendering changes. */
    var navigationVersion by mutableIntStateOf(0)

    /** Live predictive-back gesture progress in the platform's 0..1 range. */
    var predictiveBackProgress by mutableFloatStateOf(0f)

    /** Signed visual drift direction of the live predictive-back edge (-1 left, +1 right, 0 none). */
    var predictiveBackEdgeDirection by mutableFloatStateOf(0f)

    /** Preference version incremented whenever durable preferences notify a change. */
    var preferenceVersion by mutableIntStateOf(0)

    /** Publishes refreshed preferences and re-resolves the featured card only on Home. */
    fun refreshPreferences(rebindFeatured: () -> Unit) {
        preferenceVersion++
        if (navigationModel.currentRoute() is ShellRoute.Home) rebindFeatured()
    }

    /** The featured card's current contractual UI state. */
    var featuredCard by mutableStateOf<FeaturedCardUiState>(FeaturedCardUiState.Loading)

    /** Whether the cascading index picker is currently visible. */
    var indexPickerVisible by mutableStateOf(false)

    /** Whether the root exit confirmation is currently visible. */
    var exitPromptVisible by mutableStateOf(false)

    /** The scaffold resolution summary captured for the currently rendered non-home route. */
    var scaffoldResolutionSummary by mutableStateOf<List<Pair<String, String>>>(emptyList())

    /** Dynamic center-pill title supplied by a destination whose route alone cannot name the detail page. */
    var capsuleTitleOverride by mutableStateOf<String?>(null)

    /** The live perek reader surface while a reader route renders — the Back pipeline consults it. */
    var readerSurface by mutableStateOf<com.tanah.daily929.dev.reader.ui.PerekReaderSurface?>(null)
}

internal fun ShellState.retainListScrollFor(stack: List<ShellRoute>) {
    bookmarkVisitScroll.keys.retainAll { stack.getOrNull(it) == BOOKMARKS_ROUTE }
    bookmarksScroll = if (stack.lastOrNull() == BOOKMARKS_ROUTE) {
        bookmarkVisitScroll.getOrPut(stack.lastIndex) { LazyListState() }
    } else {
        null
    }
    val parashaList = ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.PARASHA_LIST)
    val hasParashaDestination = stack.any { it is ShellRoute.ParashaReader || it is ShellRoute.TiqqunOccasionReader }
    if (parashaList !in stack && !hasParashaDestination) {
        parashaScroll = ParashaScrollState()
    }
}

private val BOOKMARKS_ROUTE = ShellRoute.Scaffold(ShellRoute.ScaffoldDestination.BOOKMARKS)
