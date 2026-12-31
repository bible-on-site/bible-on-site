package com.tanah.daily929.dev

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.articles.ArticleContentCache
import com.tanah.daily929.dev.articles.SqliteArticleContentStore
import com.tanah.daily929.dev.content.AndroidAtomicFileRename
import com.tanah.daily929.dev.network.ArticleByIdOperation.ArticleDetail
import com.tanah.daily929.dev.network.GetStarterOperation.StarterArticle
import com.tanah.daily929.dev.network.GetStarterOperation.StarterSnapshot
import com.tanah.daily929.dev.network.ReaderAuthor
import com.tanah.daily929.dev.startup.StarterSnapshotCache
import com.tanah.daily929.dev.startup.StarterSnapshotRepository
import java.io.File
import kotlin.math.roundToInt
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Product-shell verification of navigation AC-6 links rendered inside a native article. */
@RunWith(AndroidJUnit4::class)
class ArticleLinkNavigationUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val harness = AdaptiveDeviceHarness(instrumentation)
    private val device = harness.device

    /** Ensures this lane runs only against the native product shell. */
    @Before
    fun setUp() {
        harness.assumeProductShellLane()
    }

    /** `/929/200/45` opens the seeded native detail of article 45 instead of the browser. */
    @Test
    fun inArticlePerekLinkOpensSeededNativeArticleDetail() = withFixtureEnvironment {
        launchFixtureArticle()

        tapArticleLink(INTERNAL_LINK_LABEL)

        assertTrue(
            "linked native article detail did not open",
            harness.waitForResource(ID_ARTICLE_DETAIL, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        awaitRenderedText(TARGET_BODY_MARKER)
        assertEquals(harness.targetPackage, device.currentPackageName)
    }

    /** `/pedia/<slug>` opens the native Tanahpedia entry surface instead of the browser. */
    @Test
    fun inArticlePediaLinkOpensNativeTanahpediaEntry() = withFixtureEnvironment {
        launchFixtureArticle()

        tapArticleLink(PEDIA_LINK_LABEL)

        assertTrue(
            "article detail remained visible after opening the Tanahpedia entry",
            harness.waitUntilGone(ID_ARTICLE_DETAIL, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        assertTrue(
            "native Tanahpedia entry surface did not open",
            harness.waitForResource(ID_TANAHPEDIA_ENTRY_MENU, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
        assertEquals(harness.targetPackage, device.currentPackageName)
    }

    /** A non-site HTTPS link leaves the app for the device's resolved browser handler. */
    @Test
    fun inArticleExternalLinkLeavesAppForBrowser() = withFixtureEnvironment {
        val handlerPackage = externalHandlerPackage()
        try {
            launchFixtureArticle()

            tapArticleLink(EXTERNAL_LINK_LABEL)

            assertTrue(
                "external handler $handlerPackage did not open",
                device.wait(Until.hasObject(By.pkg(handlerPackage)), ADAPTIVE_CONTENT_TIMEOUT_MS) == true,
            )
            assertEquals(handlerPackage, device.currentPackageName)
        } finally {
            if (handlerPackage != ANDROID_SYSTEM_PACKAGE) {
                device.executeShellCommand("am force-stop $handlerPackage")
            }
            device.pressHome()
        }
    }

    private fun withFixtureEnvironment(block: () -> Unit) {
        device.withoutStarterRefresh {
            harness.context.withArticleLinkFixture(block)
        }
    }

    private fun launchFixtureArticle() {
        val uri = Uri.parse("https://xn--febl3a.co.il/929/$ADAPTIVE_TEST_PEREK_ID/$SOURCE_ARTICLE_ID")
        harness.context.startActivity(
            Intent(Intent.ACTION_VIEW, uri)
                .setPackage(harness.targetPackage)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK),
        )
        assertTrue(
            "fixture article detail did not open",
            harness.waitForResource(ID_ARTICLE_DETAIL, ADAPTIVE_STARTUP_TIMEOUT_MS),
        )
        awaitRenderedText(INTERNAL_LINK_LABEL)
    }

    private fun awaitRenderedText(text: String) {
        assertTrue(
            "$text did not render",
            device.wait(Until.hasObject(By.textContains(text)), ADAPTIVE_CONTENT_TIMEOUT_MS) == true,
        )
    }

    private fun tapArticleLink(label: String) {
        awaitRenderedText(label)
        val point = articleLinkPoint(label)
        check(point.x in 0 until device.displayWidth && point.y in 0 until device.displayHeight) {
            "link point for $label is outside the display: $point"
        }
        device.click(point.x, point.y)
    }

    private fun articleLinkPoint(label: String): ScreenPoint {
        val activity = checkNotNull(instrumentation.resumedActivity()) { "article activity is not resumed" }
        var point: ScreenPoint? = null
        instrumentation.runOnMainSync {
            point = articleLinkPointOnMain(activity, label)
        }
        return checkNotNull(point) { "link point for $label was not computed" }
    }

    private fun externalHandlerPackage(): String {
        val output = device.executeShellCommand(
            "cmd package resolve-activity -a android.intent.action.VIEW -d $EXTERNAL_LINK_HREF",
        )
        return checkNotNull(RESOLVED_PACKAGE.find(output)?.groupValues?.get(1)) {
            "no external browser handler resolved for $EXTERNAL_LINK_HREF:\n$output"
        }
    }

}

private data class ScreenPoint(val x: Int, val y: Int)

private fun articleLinkPointOnMain(activity: Activity, label: String): ScreenPoint {
    val scroll = checkNotNull(activity.findViewById<ScrollView>(R.id.ArticleDetailContent)) {
        "article detail scroll view is missing"
    }
    val column = checkNotNull(scroll.getChildAt(0) as? LinearLayout) {
        "article detail column is missing"
    }
    val body = checkNotNull(column.getChildAt(1) as? TextView) {
        "article body text view is missing"
    }
    val text = body.text.toString()
    val start = text.indexOf(label)
    check(start >= 0) { "missing rendered link label $label" }
    val end = start + label.length
    val layout = checkNotNull(body.layout) { "article body is not laid out" }
    val line = layout.getLineForOffset(start)
    check(line == layout.getLineForOffset(end - 1)) { "link label $label wraps across lines" }
    val horizontal = (layout.getPrimaryHorizontal(start) + layout.getPrimaryHorizontal(end)) / 2f
    val vertical = (layout.getLineTop(line) + layout.getLineBottom(line)) / 2f
    val location = IntArray(2)
    body.getLocationOnScreen(location)
    return ScreenPoint(
        x = location[0] + body.compoundPaddingLeft + horizontal.roundToInt(),
        y = location[1] + body.totalPaddingTop + vertical.roundToInt(),
    )
}

private fun Context.withArticleLinkFixture(block: () -> Unit) {
    val starterFile = File(filesDir, StarterSnapshotCache.CACHE_FILE_NAME)
    val starterBackup = starterFile.takeIf(File::isFile)?.readBytes()
    val store = SqliteArticleContentStore(filesDir)
    val details = fixtureArticleDetails()
    val previousBodies = details.associate { it.id to store.get(it.id) }
    val cache = ArticleContentCache(store)
    try {
        details.forEach { cache.write(it, it.revision) }
        StarterSnapshotRepository.persist(filesDir, fixtureStarterSnapshot(), AndroidAtomicFileRename)
        block()
    } finally {
        previousBodies.forEach { (articleId, row) ->
            if (row == null) store.delete(articleId) else store.put(articleId, row)
        }
        if (starterBackup == null) starterFile.delete() else starterFile.writeBytes(starterBackup)
    }
}

private fun fixtureStarterSnapshot() = StarterSnapshot(
    revision = "article-link-ac6",
    authors = listOf(ReaderAuthor(AUTHOR_ID, FIXTURE_ARTICLE_COUNT, "", AUTHOR_NAME)),
    articles = listOf(SOURCE_ARTICLE, TARGET_ARTICLE),
    perekArticlesCounters = List(PEREK_COUNT) { index ->
        when (index + 1) {
            ADAPTIVE_TEST_PEREK_ID, TARGET_PEREK_ID -> 1
            else -> 0
        }
    },
    articleHebrewDateOverrides = emptyList(),
    perekIllustrations = emptyList(),
)

private fun fixtureArticleDetails() = listOf(
    fixtureDetail(SOURCE_ARTICLE, SOURCE_BODY),
    fixtureDetail(TARGET_ARTICLE, TARGET_BODY),
)

private fun fixtureDetail(article: StarterArticle, body: String) = ArticleDetail(
    id = article.id,
    perekId = article.perekId,
    authorId = article.authorId,
    abstract = null,
    articleContent = body,
    name = article.name,
    priority = article.priority,
    revision = ARTICLE_REVISION,
    readingMetric = null,
    progressUnits = emptyList(),
)

private const val ANDROID_SYSTEM_PACKAGE = "android"
private const val ARTICLE_REVISION = 6_045
private const val AUTHOR_ID = 92_300
private const val AUTHOR_NAME = "הרב בודק קישורים"
private const val EXTERNAL_LINK_HREF = "https://example.com/ac6-external"
private const val EXTERNAL_LINK_LABEL = "קישור חיצוני"
private const val FIXTURE_ARTICLE_COUNT = 2
private const val ID_TANAHPEDIA_ENTRY_MENU = "TanahpediaEntryMenuButton"
private const val INTERNAL_LINK_HREF = "/929/200/45"
private const val INTERNAL_LINK_LABEL = "קישור למאמר היעד"
private const val PEDIA_LINK_HREF = "/pedia/ac6-fixture-entry"
private const val PEDIA_LINK_LABEL = "קישור לערך תנכפדיה"
private const val PEREK_COUNT = 929
private const val SOURCE_ARTICLE_ID = 92_301
private const val SOURCE_TITLE = "מאמר מקור לקישורים"
private const val TARGET_ARTICLE_ID = 45
private const val TARGET_BODY_MARKER = "גוף מאמר 45 נטען מקובץ הבדיקה"
private const val TARGET_PEREK_ID = 200
private const val TARGET_TITLE = "מאמר יעד 45"
private val RESOLVED_PACKAGE = Regex("packageName=([A-Za-z0-9_.]+)")
private val SOURCE_BODY = """
    <p><a href="$INTERNAL_LINK_HREF">$INTERNAL_LINK_LABEL</a></p>
    <p><a href="$PEDIA_LINK_HREF">$PEDIA_LINK_LABEL</a></p>
    <p><a href="$EXTERNAL_LINK_HREF">$EXTERNAL_LINK_LABEL</a></p>
""".trimIndent()
private const val TARGET_BODY = "<p>גוף מאמר 45 נטען מקובץ הבדיקה</p>"
private val SOURCE_ARTICLE = StarterArticle(
    SOURCE_ARTICLE_ID, ADAPTIVE_TEST_PEREK_ID, AUTHOR_ID, null, SOURCE_TITLE, 0, ARTICLE_REVISION,
)
private val TARGET_ARTICLE = StarterArticle(
    TARGET_ARTICLE_ID, TARGET_PEREK_ID, AUTHOR_ID, null, TARGET_TITLE, 1, ARTICLE_REVISION,
)
