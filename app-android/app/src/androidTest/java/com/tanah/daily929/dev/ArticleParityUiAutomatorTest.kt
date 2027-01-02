package com.tanah.daily929.dev

import android.text.Spanned
import android.text.style.BackgroundColorSpan
import android.view.TextureView
import android.view.ViewGroup
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Recomposer
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.compositionContext
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTagsAsResourceId
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.articles.ArticleContentCache
import com.tanah.daily929.dev.articles.ArticleRepository
import com.tanah.daily929.dev.articles.SqliteArticleContentStore
import com.tanah.daily929.dev.articles.ui.ArticleDetailActions
import com.tanah.daily929.dev.articles.ui.ArticleDetailData
import com.tanah.daily929.dev.articles.ui.ArticleDetailScreen
import com.tanah.daily929.dev.articles.ui.ArticleListActions
import com.tanah.daily929.dev.articles.ui.ArticleListData
import com.tanah.daily929.dev.articles.ui.ArticleListScreen
import com.tanah.daily929.dev.navigation.ShellRoute
import com.tanah.daily929.dev.network.ArticleByIdOperation.ArticleDetail
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.GraphQLJson
import com.tanah.daily929.dev.network.ReaderReadingMetric
import com.tanah.daily929.dev.network.ReaderReadingProgressUnit
import com.tanah.daily929.dev.search.ArticleHitAttribution
import com.tanah.daily929.dev.search.ArticleSearchResult
import com.tanah.daily929.dev.search.ui.SearchResultNavigator
import com.tanah.daily929.dev.shell.theme.AlHeperekFace
import com.tanah.daily929.dev.shell.theme.BibleOnSiteTheme
import com.tanah.daily929.dev.startup.StarterSnapshotCache
import java.io.IOException
import java.util.concurrent.atomic.AtomicInteger
import kotlin.io.path.createTempDirectory
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Verifies search landing, offline badges, and the native article progress hairline. */
@RunWith(AndroidJUnit4::class)
class ArticleParityUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** The search route opens the fresh revision and places the selected hit in the native viewport. */
    @Test
    fun searchLandingBypassesMatchingCacheAndHighlightsTheHit() = withCache { cache ->
        val fresh = freshArticle()
        cache.write(fresh.copy(articleContent = "<p>גרסה ישנה</p>", revision = STARTER_REVISION), STARTER_REVISION)
        val fetches = AtomicInteger()
        val repository = ArticleRepository(cache) {
            fetches.incrementAndGet()
            fresh
        }
        val data = ArticleDetailData(starterSnapshot(), repository)
        val hit = ArticleSearchResult(
            ARTICLE_ID, PEREK_ID, ArticleHitAttribution("מחבר", "בראשית יא"), "מקום מדויק $PHRASE", PHRASE,
        )
        val resolution = SearchResultNavigator.resolve(hit) as SearchResultNavigator.Resolution.Push
        val route = resolution.route as ShellRoute.ArticleDetail
        val activity = show { ArticleDetailScreen(route, data, 1f, detailActions()) }
        assertTrue(harness.waitForResource(PROGRESS_BAR))
        instrumentation.runOnMainSync {
            val (scroll, body) = articleViews(activity)
            val text = body.text as Spanned
            val span = text.getSpans(0, text.length, BackgroundColorSpan::class.java).single()
            val start = text.getSpanStart(span)
            val end = text.getSpanEnd(span)
            assertEquals(1, fetches.get())
            assertEquals(PHRASE, text.subSequence(start, end).toString())
            assertEquals(text.toString().lastIndexOf(PHRASE), start)
            assertFalse(text.contains("גרסה ישנה"))
            val line = body.layout.getLineForOffset(start)
            val lineTop = body.top + body.totalPaddingTop + body.layout.getLineTop(line)
            val lineBottom = body.top + body.totalPaddingTop + body.layout.getLineBottom(line)
            assertTrue("search hit did not scroll (line=$lineTop, viewport=${scroll.height}, body=${body.height})",
                scroll.scrollY > 0)
            assertTrue("search hit is not fully visible", lineTop >= scroll.scrollY &&
                lineBottom <= scroll.scrollY + scroll.height)
        }
    }

    /** The list and detail use the starter metric even when an uncached body cannot load. */
    @Test
    fun offlineStarterBadgesDoNotDependOnTheBody() = withCache { cache ->
        val snapshot = starterSnapshot()
        val repo = ArticleRepository(cache) { throw IOException("offline fixture") }
        show {
            var detail by remember { mutableStateOf<ShellRoute.ArticleDetail?>(null) }
            val selected = detail
            if (selected == null) {
                ArticleListScreen(
                    ShellRoute.ArticleList(PEREK_ID), ArticleListData(snapshot, false, emptyList()),
                    ArticleListActions({}, {}, {}, { detail = it }, { null }),
                )
            } else {
                ArticleDetailScreen(selected, ArticleDetailData(snapshot, repo), 1f, detailActions())
            }
        }
        assertTrue(harness.waitForResource(LIST_BADGE))
        assertEquals(
            listOf(READING_BADGE),
            device.findObjects(By.res(ADAPTIVE_AUTOMATION_PACKAGE, LIST_BADGE)).map { it.text },
        )
        checkNotNull(device.findObject(By.text(ARTICLE_TITLE))).click()
        assertTrue(device.wait(Until.hasObject(By.text("לא ניתן לטעון את המאמר")), ADAPTIVE_CONTENT_TIMEOUT_MS) == true)
        assertEquals(
            READING_BADGE,
            device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ArticleDetailReadingTimeBadge"))?.text,
        )
    }

    /** Progress is word-weighted, and reaching the end of prose completes it before the endnotes. */
    @Test
    fun progressReachesFullAtTheEndOfProse() = withCache { cache ->
        val activity = show {
            ArticleDetailScreen(
                ShellRoute.ArticleDetail(ARTICLE_ID, PEREK_ID),
                ArticleDetailData(starterSnapshot(), ArticleRepository(cache) { freshArticle() }),
                1f,
                detailActions(),
                modifier = Modifier.width(PROGRESS_TEST_WIDTH_DP.dp),
            )
        }
        assertTrue(harness.waitForResource(PROGRESS_BAR))
        assertEquals(0f, progress(activity), 0f)
        instrumentation.runOnMainSync {
            val (scroll, body) = articleViews(activity)
            val edge = lineBottom(body, FIRST_PROSE_END)
            scroll.scrollTo(0, edge)
            assertEquals("native scroll position (viewport=${scroll.height}, body=${body.height})", edge,
                scroll.scrollY)
        }
        assertEquals(0.1f, progress(activity), 0.005f)
        instrumentation.runOnMainSync {
            val (scroll, body) = articleViews(activity)
            scroll.scrollTo(0, lineBottom(body, PROSE_END) - scroll.height)
            assertTrue("endnotes should still be below the viewport", scroll.canScrollVertically(1))
        }
        assertEquals(1f, progress(activity), 0f)
    }

    /** Inline media renders in document order and creates the platform player only after a tap. */
    @Test
    fun inlineMediaUsesDeferredNativePlayersInDocumentOrder() = withCache { cache ->
        val activity = show {
            ArticleDetailScreen(
                ShellRoute.ArticleDetail(ARTICLE_ID, PEREK_ID),
                ArticleDetailData(starterSnapshot(), ArticleRepository(cache) { inlineMediaArticle() }),
                1f,
                detailActions(),
            )
        }
        assertTrue("video surface did not render", harness.waitForResource(VIDEO_SURFACE))
        assertTrue("audio surface did not render", harness.waitForResource(AUDIO_SURFACE))
        assertTrue("video play affordance did not render", harness.waitForResource(VIDEO_PLAY))
        assertTrue("audio play affordance did not render", harness.waitForResource(AUDIO_PLAY))
        lateinit var views: InlineMediaViews
        instrumentation.runOnMainSync { views = inlineMediaViews(activity) }
        assertTrue(views.beforeText.contains(BEFORE_VIDEO_MARKER))
        assertTrue(views.headingText.contains(BETWEEN_MEDIA_MARKER))
        assertTrue("video surface is not after the opening text", views.video.top >= views.beforeBottom)
        assertTrue("middle heading is not after the video surface", views.headingTop >= views.video.bottom)
        assertTrue("audio surface is not after the middle heading", views.audio.top >= views.headingBottom)
        assertFalse("video player existed before its play affordance was tapped", views.video.hasPlaybackTexture())
        assertFalse("audio player existed before its play affordance was tapped", views.audio.hasPlaybackTexture())

        harness.clickResource(VIDEO_PLAY)

        instrumentation.await("deferred article video player creation") {
            inlineMediaViews(activity).video.hasPlaybackTexture()
        }
        instrumentation.runOnMainSync {
            assertFalse(
                "untapped audio player was created with the video player",
                inlineMediaViews(activity).audio.hasPlaybackTexture(),
            )
        }

        harness.clickResource(AUDIO_PLAY)

        instrumentation.await("deferred article audio player creation") {
            inlineMediaViews(activity).audio.hasPlaybackTexture()
        }
    }

    /** The open body uses the bundled face and repaints immediately when the article scale input changes. */
    @Test
    fun openArticleUsesBundledFaceAndRepaintsLiveArticleScale() = withCache { cache ->
        val scale = mutableStateOf(1f)
        val activity = show {
            ArticleDetailScreen(
                ShellRoute.ArticleDetail(ARTICLE_ID, PEREK_ID),
                ArticleDetailData(starterSnapshot(), ArticleRepository(cache) { freshArticle() }),
                scale.value,
                detailActions(),
            )
        }
        assertTrue(harness.waitForResource(PROGRESS_BAR))
        var body: TextView? = null
        var initialSize = 0f
        instrumentation.runOnMainSync {
            body = articleViews(activity).second
            initialSize = checkNotNull(body).textSize
            assertEquals(AlHeperekFace.Regular.load(activity), checkNotNull(body).typeface)
        }
        instrumentation.runOnMainSync { scale.value = 1.5f }
        instrumentation.await("live article-scale repaint") {
            checkNotNull(body).textSize > initialSize
        }
        instrumentation.runOnMainSync {
            assertEquals(initialSize * 1.5f, checkNotNull(body).textSize, 0.5f)
        }
    }

    /** A system dark/light transition recolors the open article in the same activity. */
    @Test
    fun systemNightModeRepaintsOpenArticleWithoutRecreating() = withCache { cache ->
        val initialMode = device.executeShellCommand("cmd uimode night").substringAfter(':').trim()
        try {
            device.executeShellCommand("cmd uimode night no")
            val activity = show {
                ArticleDetailScreen(
                    ShellRoute.ArticleDetail(ARTICLE_ID, PEREK_ID),
                    ArticleDetailData(starterSnapshot(), ArticleRepository(cache) { freshArticle() }),
                    1f,
                    detailActions(),
                )
            }
            assertTrue(harness.waitForResource(PROGRESS_BAR))
            var lightColor = 0
            instrumentation.runOnMainSync { lightColor = articleViews(activity).second.currentTextColor }

            device.executeShellCommand("cmd uimode night yes")
            instrumentation.await("dark article repaint") {
                articleViews(activity).second.currentTextColor != lightColor
            }
            assertTrue("article activity was recreated entering night mode",
                instrumentation.resumedActivity() === activity)
            var darkColor = 0
            instrumentation.runOnMainSync { darkColor = articleViews(activity).second.currentTextColor }

            device.executeShellCommand("cmd uimode night no")
            instrumentation.await("light article repaint") {
                articleViews(activity).second.currentTextColor != darkColor
            }
            assertTrue("article activity was recreated leaving night mode",
                instrumentation.resumedActivity() === activity)
        } finally {
            device.executeShellCommand("cmd uimode night $initialMode")
        }
    }

    private fun show(content: @Composable () -> Unit): ComponentActivity {
        harness.launchHome()
        val activity = checkNotNull(instrumentation.resumedActivity()) as ComponentActivity
        instrumentation.runOnMainSync {
            activity.setContent {
                BibleOnSiteTheme {
                    Box(Modifier.fillMaxSize().safeDrawingPadding().semantics { testTagsAsResourceId = true }) {
                        content()
                    }
                }
            }
        }
        return activity
    }

    private fun <T> withCache(block: (ArticleContentCache) -> T): T {
        val directory = createTempDirectory(harness.context.cacheDir.toPath(), FIXTURE_ID).toFile()
        return try {
            block(ArticleContentCache(SqliteArticleContentStore(directory)))
        } finally {
            directory.deleteRecursively()
        }
    }

    private fun progress(activity: ComponentActivity): Float {
        lateinit var recomposer: Recomposer
        instrumentation.runOnMainSync {
            val content = activity.findViewById<ViewGroup>(android.R.id.content)
            recomposer = checkNotNull(content.getChildAt(0).compositionContext as? Recomposer)
            Snapshot.sendApplyNotifications()
        }
        runBlocking { recomposer.awaitIdle() }
        device.waitForIdle()
        instrumentation.waitForIdleSync()
        val root = checkNotNull(instrumentation.uiAutomation.rootInActiveWindow)
        val meter = checkNotNull(findAccessibilityNode(root))
        check(meter.refresh()) { "Article progress indicator is no longer visible" }
        return checkNotNull(meter.rangeInfo).current
    }
}

private fun findAccessibilityNode(node: AccessibilityNodeInfo): AccessibilityNodeInfo? {
    if (node.viewIdResourceName == "$ADAPTIVE_AUTOMATION_PACKAGE:id/$PROGRESS_BAR") return node
    return (0 until node.childCount).firstNotNullOfOrNull {
        node.getChild(it)?.let(::findAccessibilityNode)
    }
}

private fun articleViews(activity: ComponentActivity): Pair<ScrollView, TextView> {
    val scroll = checkNotNull(activity.findViewById<ScrollView>(R.id.ArticleDetailContent))
    val body = (scroll.getChildAt(0) as LinearLayout).getChildAt(1) as TextView
    return scroll to body
}

private fun lineBottom(body: TextView, lastWords: String): Int {
    val offset = body.text.indexOf(lastWords)
    check(offset >= 0) { "Missing prose marker: $lastWords" }
    return body.top + body.totalPaddingTop + body.layout.getLineBottom(
        body.layout.getLineForOffset(offset + lastWords.length - 1),
    )
}

/** The ordered native pieces of the inline-media fixture body. */
private data class InlineMediaViews(
    val beforeText: CharSequence,
    val beforeBottom: Int,
    val headingText: CharSequence,
    val headingTop: Int,
    val headingBottom: Int,
    val video: ViewGroup,
    val audio: ViewGroup,
)

private fun inlineMediaViews(activity: ComponentActivity): InlineMediaViews {
    val scroll = checkNotNull(activity.findViewById<ScrollView>(R.id.ArticleDetailContent))
    val column = checkNotNull(scroll.getChildAt(0) as? LinearLayout) { "article detail column is missing" }
    check(column.childCount == INLINE_MEDIA_CHILD_COUNT) {
        "inline media fixture did not split into ordered body children"
    }
    val before = checkNotNull(column.getChildAt(1) as? TextView) { "opening inline-media text is missing" }
    val video = checkNotNull(column.getChildAt(2) as? ViewGroup) { "inline video surface is missing" }
    val heading = checkNotNull(column.getChildAt(3) as? TextView) { "middle inline-media text is missing" }
    val audio = checkNotNull(column.getChildAt(4) as? ViewGroup) { "inline audio surface is missing" }
    return InlineMediaViews(
        beforeText = before.text,
        beforeBottom = before.bottom,
        headingText = heading.text,
        headingTop = heading.top,
        headingBottom = heading.bottom,
        video = video,
        audio = audio,
    )
}

private fun ViewGroup.hasPlaybackTexture(): Boolean = (0 until childCount).any { getChildAt(it) is TextureView }

private fun detailActions() = ArticleDetailActions(back = {}, openAuthor = {}, openLink = {})

private fun starterSnapshot(): GetStarterOperation.StarterSnapshot {
    val article = GetStarterOperation.StarterArticle(
        ARTICLE_ID, PEREK_ID, 1, null, ARTICLE_TITLE, 0, revision = STARTER_REVISION,
        readingMetric = READING_METRIC,
    )
    val empty = article.copy(id = ARTICLE_ID + 1, name = "מאמר ריק",
        readingMetric = READING_METRIC.copy(wordCount = 0, estimatedSeconds = 0))
    val response = GetStarterOperation.ResponseData(
        GetStarterOperation.StarterSnapshot(
            FIXTURE_ID, emptyList(), listOf(article, empty),
            List(929) { if (it + 1 == PEREK_ID) 2 else 0 }, emptyList(), emptyList(),
        ),
    )
    val payload = GraphQLJson.format.encodeToString(GetStarterOperation.ResponseData.serializer(), response)
    return checkNotNull(StarterSnapshotCache.parse(payload)?.content)
}

private fun freshArticle(): ArticleDetail {
    val first = "$PHRASE " + "קריאה רציפה במאמר הזה ".repeat(100) + FIRST_PROSE_END
    val second = "מקום מדויק $PHRASE " + "עוד מילים לאחר המקום המדויק ".repeat(100) + PROSE_END
    val notes = "הערות שאינן חלק מאורך המאמר ".repeat(100)
    return ArticleDetail(
        ARTICLE_ID, PEREK_ID, 1, null, """<p>$first</p><p>$second</p><div class="endnotes">$notes</div>""",
        ARTICLE_TITLE, 0, STARTER_REVISION + 1, READING_METRIC,
        listOf(ReaderReadingProgressUnit("0", 30, 30), ReaderReadingProgressUnit("1", 270, 300)),
    )
}

private fun inlineMediaArticle() = ArticleDetail(
    ARTICLE_ID,
    PEREK_ID,
    1,
    null,
    """<p>$BEFORE_VIDEO_MARKER</p><video controls><source src="$VIDEO_MEDIA_URL" type="video/mp4"></video>""" +
        """<h2>$BETWEEN_MEDIA_MARKER</h2><audio controls src="$AUDIO_MEDIA_URL"></audio>""",
    ARTICLE_TITLE,
    0,
    STARTER_REVISION + 1,
    null,
    emptyList(),
)

private const val ARTICLE_ID = 91_001
private const val PEREK_ID = 11
private const val STARTER_REVISION = 4
private const val ARTICLE_TITLE = "מאמר לבדיקת קריאה"
private const val PHRASE = "שלום עולם"
private const val FIRST_PROSE_END = "סוף הפסקה הראשונה"
private const val PROSE_END = "סוף חלק הקריאה"
private const val BEFORE_VIDEO_MARKER = "פתיח לפני הסרטון"
private const val BETWEEN_MEDIA_MARKER = "כותרת בין הסרטון לשיעור"
private const val VIDEO_MEDIA_URL = "appfixture://article-media/video"
private const val AUDIO_MEDIA_URL = "appfixture://article-media/audio"
private const val VIDEO_SURFACE = "ArticleVideoPlayer"
private const val AUDIO_SURFACE = "ArticleAudioPlayer"
private const val VIDEO_PLAY = "ArticleVideoPlay"
private const val AUDIO_PLAY = "ArticleAudioPlay"
private const val INLINE_MEDIA_CHILD_COUNT = 5
// The progress fixture needs one prose block outside the viewport even on wide tablets.
private const val PROGRESS_TEST_WIDTH_DP = 480
private const val READING_BADGE = "זמן קריאה משוער: 2 דקות"
private const val LIST_BADGE = "ArticleReadingTimeBadge"
private const val PROGRESS_BAR = "ArticleReadingProgressBar"
private const val FIXTURE_ID = "article-parity"
private val READING_METRIC = ReaderReadingMetric(300, 120, 150, 1, FIXTURE_ID)
