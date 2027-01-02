package com.tanah.daily929.dev.shell

import android.content.Context
import android.os.Handler
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import com.tanah.daily929.dev.articles.ArticleContentCache
import com.tanah.daily929.dev.articles.ArticleListPolicy
import com.tanah.daily929.dev.articles.ArticleRepository
import com.tanah.daily929.dev.articles.SqliteArticleContentStore
import com.tanah.daily929.dev.articles.createAuthorPortraitLoader
import com.tanah.daily929.dev.articles.ui.ArticleDetailActions
import com.tanah.daily929.dev.articles.ui.ArticleDetailData
import com.tanah.daily929.dev.articles.ui.ArticleDetailScreen
import com.tanah.daily929.dev.articles.ui.ArticleListActions
import com.tanah.daily929.dev.articles.ui.ArticleListData
import com.tanah.daily929.dev.articles.ui.ArticleListScreen
import com.tanah.daily929.dev.articles.ui.LocalAuthorPortraitLoader
import com.tanah.daily929.dev.calendar.LearningDateResolver
import com.tanah.daily929.dev.composition.AndroidReaderGraphQLFactory
import com.tanah.daily929.dev.content.AndroidAtomicFileRename
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.reader.illustrations.PerekIllustrationStore
import com.tanah.daily929.dev.reader.perushim.ContentLinkClassifier
import com.tanah.daily929.dev.reader.perushim.ContentLinkTarget
import com.tanah.daily929.dev.reader.ui.PerekReaderSurface
import com.tanah.daily929.dev.shell.info.openExternal
import com.tanah.daily929.dev.startup.ReconnectRefreshGate
import com.tanah.daily929.dev.startup.StarterSnapshotRepository
import com.tanah.daily929.dev.tanahpedia.pediaSlug
import java.util.TimeZone
import java.util.concurrent.Executor

internal class ShellArticles(
    private val activity: ProductShellActivity,
    private val state: ShellState,
    private val handler: Handler,
    background: Executor,
    private val navigator: ShellNavigator,
    private val router: DeepLinkRouter,
) {
    private val directory = activity.applicationContext.filesDir
    private val service = activity.articleService ?: AndroidReaderGraphQLFactory.create(activity)
    private val refreshGate = ReconnectRefreshGate()
    private val cache = ArticleContentCache(SqliteArticleContentStore(directory))
    val articles = ArticleRepository(cache, service::getArticleById)
    val portraits = createAuthorPortraitLoader(activity)
    private val starter = StarterSnapshotRepository(
        background, service::getStarterRevision, service::getStarter,
        { StarterSnapshotRepository.persist(directory, it, AndroidAtomicFileRename) },
        { snapshot -> cache.prune(snapshot.articles.associate { it.id to it.revision }) },
    )

    fun refresh() = refresh(reconnect = false)

    fun refresh(reconnect: Boolean) {
        if (!refreshGate.begin(reconnect)) return
        state.articleStarterLoading = true
        starter.refresh(state.starterSnapshot) { snapshot ->
            handler.post {
                if (activity.isDestroyed) return@post
                if (snapshot != null) {
                    state.starterSnapshot = snapshot
                    PerekIllustrationStore.publish(snapshot.content)
                    state.searchEnvironment?.starterSnapshot = snapshot
                    state.readerSurface?.articleMode?.refreshCount()
                    if (state.navigationModel.currentRoute() is ShellRoute.Home) navigator.featuredBinder?.bind()
                }
                state.articleStarterLoading = false
                if (refreshGate.finish()) refresh()
            }
        }
    }

    fun listActions(back: (() -> Unit)?) = ArticleListActions(
        back = back,
        retry = ::refresh,
        openAuthor = ::openAuthor,
        openDetail = navigator::pushUser,
        source = { state.catalog?.perekSource(it) },
    )

    fun openAuthor(authorId: Int) {
        val route = ShellRoute.ArticleList(authorId = authorId)
        if (state.navigationModel.currentRoute() != route) navigator.pushUser(route)
    }

    fun learningDates(perekId: Int? = null): List<ArticleListPolicy.LearningDate> {
        val timezone = TimeZone.getTimeZone(LearningDateResolver.JERUSALEM_TIMEZONE_ID)
        val date = LearningDateResolver.learningHebrewDate(System.currentTimeMillis()) {
            timezone.getOffset(it).toLong()
        }
        val today = state.schedule?.resolveDay(date.toDateNumber())?.perekId?.let {
            ArticleListPolicy.LearningDate(date.month, date.day, it)
        }
        return state.learningCalendar.learningDates(today, perekId)
    }

    fun installReaderArticles(surface: PerekReaderSurface) {
        surface.articleMode.install(
            initiallyOpen = state.readerArticlesOpen,
            changed = { open ->
                state.readerArticlesOpen = open
                surface.analytics.onArticlesVisibilityChanged(open)
            },
            detailChanged = surface.analytics::onArticleDetailVisibilityChanged,
            count = { state.starterSnapshot?.articleCount(it) },
        ) { perek ->
            CompositionLocalProvider(LocalAuthorPortraitLoader provides portraits) {
                val detail = surface.articleMode.detailRoute
                if (detail == null) {
                    val actions = listActions(back = null).copy(openDetail = { route ->
                        if (surface.articleMode.docked) {
                            surface.articleMode.openDetail(route)
                        } else {
                            navigator.pushUser(route)
                        }
                    })
                    ArticleListScreen(
                        ShellRoute.ArticleList(perekId = perek),
                        ArticleListData(
                            state.starterSnapshot?.content,
                            state.articleStarterLoading,
                            learningDates(perek),
                        ),
                        actions,
                        onWheelOverflow = { surface.articleMode.docked && surface.readerInput.overflow(it) },
                    )
                } else {
                    val scale = remember(state.preferenceVersion) {
                        state.preferences?.articleFontFactor?.toFloat() ?: 1f
                    }
                    ArticleDetailScreen(
                        detail,
                        ArticleDetailData(
                            state.starterSnapshot?.content,
                            articles,
                            perekSource = { state.catalog?.perekSource(it) },
                            lessonsVolume = state.preferences?.lessonsVolume?.toFloat() ?: 1f,
                        ),
                        scale,
                        ArticleDetailActions(
                            back = { surface.articleMode.closeDetail() },
                            openAuthor = ::openAuthor,
                            openLink = { openLink(activity, it) },
                            wheelOverflow = { surface.articleMode.docked && surface.readerInput.overflow(it) },
                        ),
                    )
                }
            }
        }
    }

    fun openLink(context: Context, href: String) {
        when (val link = ContentLinkClassifier.classify(href)) {
            is ContentLinkTarget.Perek -> router.route(link.target)
            is ContentLinkTarget.PediaEntry -> pediaSlug(link.href)
                ?.let { navigator.pushUser(ShellRoute.TanahpediaEntry(it)) }
            null -> Unit
            else -> openExternal(context, link.href)
        }
    }
}
