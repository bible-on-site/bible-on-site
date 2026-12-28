package com.tanah.daily929.dev

import android.content.Context
import android.net.ConnectivityManager
import android.provider.Settings
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.Direction
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import androidx.test.uiautomator.waitForStableInActiveWindow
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
import kotlinx.coroutines.delay
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Covers the product shell's offline Authors and Article flow. */
@RunWith(AndroidJUnit4::class)
class ArticleOfflineParityUiAutomatorTest {
    private val harness = AdaptiveDeviceHarness(InstrumentationRegistry.getInstrumentation())
    private val device = harness.device

    /** Shows cached author counts and the body with the same revision as the starter header. */
    @Test
    fun authorsAndExactRevisionArticleRemainReadableInAirplaneMode() {
        harness.assumeProductShellLane()
        device.withAirplaneMode(harness.context) {
            harness.context.withOfflineArticleFixture {
                openAuthorsArticleList()
                device.awaitSettledArticleNode(By.textContains(CACHED_TITLE)).click()
                device.awaitSettledArticleNode(By.textContains(CACHED_BODY))
                assertFalse("a matching cached article reported failure", device.hasObject(By.text(LOAD_FAILURE)))
            }
        }
    }

    /** An absent body degrades to a retryable error, and tapping retry reloads the content. */
    @Test
    fun neverCachedArticleShowsRetryAndRetryLoadsTheBodyWhenItBecomesAvailable() {
        harness.assumeProductShellLane()
        device.withAirplaneMode(harness.context) {
            harness.context.withOfflineArticleFixture { cache ->
                openAuthorsArticleList()
                device.awaitSettledArticleNode(By.textContains(UNCACHED_TITLE)).click()
                device.awaitSettledArticleNode(By.text(LOAD_FAILURE))
                val retry = device.awaitSettledArticleNode(By.text("נסה שוב"))
                assertFalse(device.hasObject(By.textContains(RETRY_BODY)))

                cache.write(UNCACHED_ARTICLE.detail(RETRY_BODY), ARTICLE_REVISION)
                retry.click()
                device.awaitSettledArticleNode(By.textContains(RETRY_BODY))
                assertFalse("failure remained after a successful retry", device.hasObject(By.text(LOAD_FAILURE)))
            }
        }
    }

    private fun openAuthorsArticleList() {
        harness.launchHome()
        val authors = By.res(ADAPTIVE_AUTOMATION_PACKAGE, "HomeAuthors")
        if (!device.hasObject(authors)) {
            val home = device.awaitSettledArticleNode(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_HOME_SCROLL))
            checkNotNull(home.scrollUntil(Direction.DOWN, Until.findObject(authors))) {
                "Home did not offer the Authors destination"
            }
        }
        device.awaitSettledArticleNode(authors).click()
        device.awaitSettledArticleNode(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "AuthorsCollectionView"))
        device.awaitSettledArticleNode(By.textContains("2 מאמרים"))
        device.awaitSettledArticleNode(By.textContains(AUTHOR_NAME)).click()
        device.awaitSettledArticleNode(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_ARTICLES_COLLECTION))
    }
}

private fun UiDevice.awaitSettledArticleNode(selector: BySelector): UiObject2 {
    checkNotNull(wait(Until.findObject(selector), ADAPTIVE_CONTENT_TIMEOUT_MS)) { "Missing $selector" }
    val stable = waitForStableInActiveWindow(requireStableScreenshot = false)
    assertFalse("Layout did not settle for $selector", stable.isTimeout)
    return checkNotNull(findObject(selector)) { "$selector disappeared after layout settled" }
}

private fun UiDevice.withAirplaneMode(context: Context, block: () -> Unit) {
    val wasAirplaneMode = Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0) == 1
    val wasWifiOn = executeShellCommand("settings get global wifi_on").trim() in setOf("1", "2")
    val network = checkNotNull(context.getSystemService(ConnectivityManager::class.java))
    try {
        executeShellCommand("cmd connectivity airplane-mode enable")
        executeShellCommand("svc wifi disable")
        assertTrue(Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0) == 1)
        runBlocking {
            withTimeout(ADAPTIVE_INTERACTION_TIMEOUT_MS) {
                while (network.activeNetwork != null) delay(NETWORK_POLL_INTERVAL_MS)
            }
        }
        block()
    } finally {
        val airplane = if (wasAirplaneMode) "enable" else "disable"
        val wifi = if (wasWifiOn) "enable" else "disable"
        executeShellCommand("cmd connectivity airplane-mode $airplane")
        executeShellCommand("svc wifi $wifi")
    }
}

private fun Context.withOfflineArticleFixture(block: (ArticleContentCache) -> Unit) {
    val starter = File(filesDir, StarterSnapshotCache.CACHE_FILE_NAME)
    val previousStarter = starter.takeIf(File::isFile)?.readBytes()
    val store = SqliteArticleContentStore(filesDir)
    val articles = listOf(CACHED_ARTICLE, UNCACHED_ARTICLE)
    val previousBodies = articles.associate { it.id to store.get(it.id) }
    val cache = ArticleContentCache(store)
    try {
        store.delete(UNCACHED_ARTICLE.id)
        cache.write(CACHED_ARTICLE.detail(CACHED_BODY), ARTICLE_REVISION)
        StarterSnapshotRepository.persist(
            filesDir,
            StarterSnapshot(
                revision = "offline-article-parity",
                authors = listOf(ReaderAuthor(AUTHOR_ID, articles.size, "", AUTHOR_NAME)),
                articles = articles,
                perekArticlesCounters = List(PEREK_COUNT) {
                    if (it + 1 == ADAPTIVE_TEST_PEREK_ID) articles.size else 0
                },
                articleHebrewDateOverrides = emptyList(),
                perekIllustrations = emptyList(),
            ),
            AndroidAtomicFileRename,
        )
        block(cache)
    } finally {
        previousBodies.forEach { (id, row) -> if (row == null) store.delete(id) else store.put(id, row) }
        if (previousStarter == null) starter.delete() else starter.writeBytes(previousStarter)
    }
}

private fun StarterArticle.detail(body: String) = ArticleDetail(
    id, perekId, authorId, abstract, "<p>$body</p>", name, priority, revision, null, emptyList(),
)

private const val NETWORK_POLL_INTERVAL_MS = 50L
private const val PEREK_COUNT = 929
private const val AUTHOR_ID = 92_100
private const val ARTICLE_REVISION = 4
private const val AUTHOR_NAME = "הרב לבדיקת מאמרים"
private const val CACHED_TITLE = "מאמר שמור"
private const val UNCACHED_TITLE = "מאמר שלא נשמר"
private const val CACHED_BODY = "גוף המאמר שנשמר מראש"
private const val RETRY_BODY = "גוף המאמר שהפך זמין לניסיון חוזר"
private const val LOAD_FAILURE = "לא ניתן לטעון את המאמר"
private val CACHED_ARTICLE =
    StarterArticle(92_101, ADAPTIVE_TEST_PEREK_ID, AUTHOR_ID, null, CACHED_TITLE, 0, ARTICLE_REVISION)
private val UNCACHED_ARTICLE = CACHED_ARTICLE.copy(id = 92_102, name = UNCACHED_TITLE, priority = 1)
