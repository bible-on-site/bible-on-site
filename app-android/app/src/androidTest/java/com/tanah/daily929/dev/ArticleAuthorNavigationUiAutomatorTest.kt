package com.tanah.daily929.dev

import android.content.Context
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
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
import org.junit.Assert.assertFalse
import org.junit.Test
import org.junit.runner.RunWith

/** Verifies that article author buttons open an author-scoped list in the product shell. */
@RunWith(AndroidJUnit4::class)
class ArticleAuthorNavigationUiAutomatorTest {
    private val harness = AdaptiveDeviceHarness(InstrumentationRegistry.getInstrumentation())
    private val device = harness.device

    /** The detail byline opens the first author's list instead of all articles. */
    @Test
    fun tappingAuthorInArticleDetailOpensOnlyThatAuthorsArticles() = withArticlePanel {
        awaitNode(By.text(FIRST_TITLE)).click()
        awaitNode(By.textContains(ARTICLE_BODY))

        awaitNode(By.clickable(true).hasDescendant(By.text(FIRST_AUTHOR))).click()

        assertScopedList(FIRST_AUTHOR, FIRST_TITLE, SECOND_TITLE)
    }

    /** The reader's article row opens the second author's list instead of all articles. */
    @Test
    fun tappingAuthorInArticleListOpensOnlyThatAuthorsArticles() = withArticlePanel {
        awaitNode(By.clickable(true).hasDescendant(By.text(SECOND_AUTHOR))).click()

        assertScopedList(SECOND_AUTHOR, SECOND_TITLE, FIRST_TITLE)
    }

    private fun withArticlePanel(block: () -> Unit) {
        harness.assumeProductShellLane()
        val wasAirplaneMode = device.executeShellCommand("cmd connectivity airplane-mode").trim() == "enabled"
        val wasWifiOn = device.executeShellCommand("settings get global wifi_on").trim() in setOf("1", "2")
        try {
            device.executeShellCommand("cmd connectivity airplane-mode enable")
            device.executeShellCommand("svc wifi disable")
            harness.context.withAuthorNavigationFixture {
                harness.launchReader()
                harness.clickResource(ID_ARTICLES_BUTTON)
                awaitNode(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_READER_ARTICLES_VIEW))
                awaitNode(By.text(FIRST_TITLE))
                awaitNode(By.text(SECOND_TITLE))
                block()
            }
        } finally {
            val airplane = if (wasAirplaneMode) "enable" else "disable"
            val wifi = if (wasWifiOn) "enable" else "disable"
            device.executeShellCommand("cmd connectivity airplane-mode $airplane")
            device.executeShellCommand("svc wifi $wifi")
        }
    }

    private fun assertScopedList(author: String, included: String, excluded: String) {
        awaitNode(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ArticlesNavigationButton"))
        awaitNode(By.text(author).clickable(false))
        val collection = By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_ARTICLES_COLLECTION)
        awaitNode(collection.hasDescendant(By.text(included)))
        assertFalse("The other author's article was visible", device.hasObject(By.text(excluded)))
        val search = awaitNode(By.res(ADAPTIVE_AUTOMATION_PACKAGE, "ArticlesSearchInput"))
        search.text = excluded
        awaitNode(By.text("לא נמצאו מאמרים"))
    }

    private fun awaitNode(selector: BySelector): UiObject2 {
        checkNotNull(device.wait(Until.findObject(selector), ADAPTIVE_CONTENT_TIMEOUT_MS)) { "Missing $selector" }
        val stable = device.waitForStableInActiveWindow(requireStableScreenshot = false)
        assertFalse("Layout did not settle for $selector", stable.isTimeout)
        return checkNotNull(device.findObject(selector)) { "$selector disappeared after layout settled" }
    }
}

private fun Context.withAuthorNavigationFixture(block: () -> Unit) {
    val starter = File(filesDir, StarterSnapshotCache.CACHE_FILE_NAME)
    val previousStarter = starter.takeIf(File::isFile)?.readBytes()
    val store = SqliteArticleContentStore(filesDir)
    val previousBody = store.get(FIRST_ARTICLE.id)
    try {
        val article = FIRST_ARTICLE
        val body = ArticleDetail(
            article.id, article.perekId, article.authorId, article.abstract, "<p>$ARTICLE_BODY</p>",
            article.name, article.priority, article.revision, null, emptyList(),
        )
        ArticleContentCache(store).write(body, ARTICLE_REVISION)
        StarterSnapshotRepository.persist(
            filesDir,
            StarterSnapshot(
                revision = "article-author-navigation",
                authors = listOf(
                    ReaderAuthor(FIRST_AUTHOR_ID, 1, "", FIRST_AUTHOR),
                    ReaderAuthor(SECOND_AUTHOR_ID, 1, "", SECOND_AUTHOR),
                ),
                articles = listOf(FIRST_ARTICLE, SECOND_ARTICLE),
                perekArticlesCounters = List(PEREK_COUNT) { if (it + 1 == ADAPTIVE_TEST_PEREK_ID) 2 else 0 },
                articleHebrewDateOverrides = emptyList(),
                perekIllustrations = emptyList(),
            ),
            AndroidAtomicFileRename,
        )
        block()
    } finally {
        if (previousBody == null) store.delete(FIRST_ARTICLE.id) else store.put(FIRST_ARTICLE.id, previousBody)
        if (previousStarter == null) starter.delete() else starter.writeBytes(previousStarter)
    }
}

private const val PEREK_COUNT = 929
private const val FIRST_AUTHOR_ID = 93_100
private const val SECOND_AUTHOR_ID = 93_200
private const val ARTICLE_REVISION = 4
private const val FIRST_AUTHOR = "מחבר ראשון"
private const val SECOND_AUTHOR = "מחבר שני"
private const val FIRST_TITLE = "מאמר על החסד"
private const val SECOND_TITLE = "מאמר על המשפט"
private const val ARTICLE_BODY = "גוף המאמר של המחבר הראשון"
private val FIRST_ARTICLE =
    StarterArticle(93_101, ADAPTIVE_TEST_PEREK_ID, FIRST_AUTHOR_ID, null, FIRST_TITLE, 0, ARTICLE_REVISION)
private val SECOND_ARTICLE =
    StarterArticle(93_201, ADAPTIVE_TEST_PEREK_ID, SECOND_AUTHOR_ID, null, SECOND_TITLE, 1, ARTICLE_REVISION)
