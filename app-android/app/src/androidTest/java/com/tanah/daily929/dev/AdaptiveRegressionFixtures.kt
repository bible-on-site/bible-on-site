package com.tanah.daily929.dev

import android.app.Instrumentation
import android.content.Context
import android.content.Intent
import android.graphics.Rect
import android.net.Uri
import android.os.SystemClock
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.UiObject2
import androidx.test.uiautomator.Until
import com.tanah.daily929.dev.articles.ArticleContentCache
import com.tanah.daily929.dev.articles.SqliteArticleContentStore
import com.tanah.daily929.dev.network.ArticleByIdOperation
import com.tanah.daily929.dev.network.GetStarterOperation
import com.tanah.daily929.dev.network.GraphQLJson
import com.tanah.daily929.dev.network.ReaderAuthor
import com.tanah.daily929.dev.startup.StarterSnapshotCache
import java.io.File
import java.util.regex.Pattern
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue

internal const val ADAPTIVE_AUTOMATION_PACKAGE = "com.tanah.daily929"
internal const val ADAPTIVE_STARTUP_TIMEOUT_MS = 30_000L
internal const val ADAPTIVE_CONTENT_TIMEOUT_MS = 20_000L
internal const val ADAPTIVE_INTERACTION_TIMEOUT_MS = 8_000L
internal const val ADAPTIVE_INSTALL_TIMEOUT_MS = 90_000L
internal const val ADAPTIVE_TEST_PEREK_ID = 11
internal const val ADAPTIVE_TEST_PEREK_SOURCE = "בראשית יא"
internal const val ADAPTIVE_SELECTION_ONE_PASUK = "1 פסוקים נבחרו"

internal const val ID_ADAPTIVE_RAIL = "AdaptiveNavigationRail"
internal const val ID_ARTICLE_DETAIL = "ArticleDetailContent"
internal const val ID_ARTICLE_PREVIEW = "AuthorArticlePreview"
internal const val ID_ARTICLES_BUTTON = "ArticlesButton"
internal const val ID_ARTICLES_COLLECTION = "ArticlesCollectionView"
internal const val ID_CANCEL_PERUSHIM_DOWNLOAD = "CancelPerushimDownloadButton"
internal const val ID_COMPANION_PANE = "ReaderCompanionPane"
internal const val ID_COMPANION_READING = "CompanionPerushimReading"
internal const val ID_COMPANION_TOGGLE = "CompanionPerushimToggle"
internal const val ID_GO_TO_PERUSHIM_SETTINGS = "GoToPerushimSettingsButton"
internal const val ID_HOME_INDEX = "HomeIndex"
internal const val ID_HOME_SCROLL = "HomeScrollView"
internal const val ID_PASUK_TEXT = "PasukText"
internal const val ID_PEREK_PICKER_CARD = "PerekPickerCard"
internal const val ID_PEREK_SOURCE = "PerekSource"
internal const val ID_PERUSH_CHECKBOX = "PerushCheckBox"
internal const val ID_PERUSH_NAME_SEARCH = "PerushNameSearch"
internal const val ID_PERUSHIM_CHEVRON = "PerushimChevronButton"
internal const val ID_READER_ARTICLES_VIEW = "ReaderArticlesView"
internal const val ID_READER_SURFACE = "PerekReaderSurface"
internal const val ID_REMOVE_PERUSHIM = "RemovePerushimButton"
internal const val ID_SELECTION_BAR = "SelectionBar"
internal const val ID_SELECTION_COUNT = "SelectionCountLabel"
internal const val ID_TOP_BAR_HOME = "TopBarHomeButton"

private const val DEFAULT_ARTICLE_COUNT = 20
private const val PEREK_COUNT = 929
private const val SWIPE_STEPS = 24
private const val SWIPE_MARGIN_DIVISOR = 6
private const val MAX_SCROLL_ATTEMPTS = 8
private const val SETTLE_SLEEP_MS = 250L
private const val ARTICLE_PREFIX = "מאמר בדיקה "
private const val FIRST_ARTICLE_ID = 90_001
private const val DETAIL_REVISION = 7_700
private const val DETAIL_PARAGRAPH_COUNT = 24

/** Foldable device-state identifiers reported by `cmd device_state print-states`. */
internal data class DeviceStateIds(
    val closed: Int?,
    val halfOpened: Int?,
    val opened: Int?,
)

/** Shared UiAutomator primitives for API 35 adaptive regression suites. */
internal class AdaptiveDeviceHarness(
    private val instrumentation: Instrumentation,
) {
    val device: UiDevice = UiDevice.getInstance(instrumentation)
    val context: Context = instrumentation.targetContext
    val targetPackage: String = context.packageName

    /** Ensures tests run only against the native product-shell lane. */
    fun assumeProductShellLane() {
        assumeTrue(
            "Adaptive UiAutomator regression runs on internal/production lanes",
            targetPackage.endsWith(".internal") || targetPackage.endsWith(".production"),
        )
    }

    /** Launches the reader at [perekId] and waits for scripture to render. */
    fun launchReader(perekId: Int = ADAPTIVE_TEST_PEREK_ID, pasuk: Int? = null) {
        val suffix = if (pasuk != null) "?pasuk=$pasuk" else ""
        val uri = Uri.parse("https://xn--febl3a.co.il/929/$perekId$suffix")
        context.startActivity(
            Intent(Intent.ACTION_VIEW, uri)
                .setPackage(targetPackage)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK),
        )
        assertTrue("reader surface did not open", waitForResource(ID_READER_SURFACE, ADAPTIVE_STARTUP_TIMEOUT_MS))
        assertTrue("scripture did not load", waitForResource(ID_PASUK_TEXT, ADAPTIVE_CONTENT_TIMEOUT_MS))
    }

    /** Launches the Home screen and waits for [ID_HOME_SCROLL] to render. */
    fun launchHome() {
        val intent = checkNotNull(context.packageManager.getLaunchIntentForPackage(targetPackage)) {
            "launcher intent missing for $targetPackage"
        }.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
        context.startActivity(intent)
        assertTrue("home did not open", waitForResource(ID_HOME_SCROLL, ADAPTIVE_STARTUP_TIMEOUT_MS))
    }

    /** Waits for [resourceId] under the production automation package. */
    fun waitForResource(resourceId: String, timeoutMs: Long = ADAPTIVE_INTERACTION_TIMEOUT_MS): Boolean =
        device.wait(Until.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, resourceId)), timeoutMs) == true

    /** Waits until [resourceId] disappears from the accessibility hierarchy. */
    fun waitUntilGone(resourceId: String, timeoutMs: Long = ADAPTIVE_INTERACTION_TIMEOUT_MS): Boolean =
        device.wait(Until.gone(By.res(ADAPTIVE_AUTOMATION_PACKAGE, resourceId)), timeoutMs) == true

    /** Returns the visible bounds of [resourceId] after waiting for it to appear. */
    fun requireBounds(resourceId: String, timeoutMs: Long = ADAPTIVE_INTERACTION_TIMEOUT_MS): Rect {
        assertTrue("$resourceId did not appear", waitForResource(resourceId, timeoutMs))
        return checkNotNull(device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, resourceId))) {
            "$resourceId disappeared before reading bounds"
        }.visibleBounds
    }

    /** Clicks [resourceId] after verifying it is present. */
    fun clickResource(resourceId: String, timeoutMs: Long = ADAPTIVE_INTERACTION_TIMEOUT_MS) {
        assertTrue("$resourceId did not appear before click", waitForResource(resourceId, timeoutMs))
        checkNotNull(device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, resourceId))).click()
    }

    /**
     * Ensures the bundled offline perushim notes pack is materialized and at least one perush
     * is checked so docked companion reading renders real commentary rows.
     */
    fun ensureDockedPerushimReadingReady(perekId: Int = ADAPTIVE_TEST_PEREK_ID) {
        assertTrue("companion pane did not appear", waitForResource(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS))
        if (waitForResource(ID_COMPANION_READING, ADAPTIVE_INTERACTION_TIMEOUT_MS)) {
            return
        }
        if (device.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_GO_TO_PERUSHIM_SETTINGS))) {
            clickResource(ID_GO_TO_PERUSHIM_SETTINGS)
            assertTrue(
                "notes pack install did not start or finish",
                waitForResource(ID_CANCEL_PERUSHIM_DOWNLOAD, ADAPTIVE_INTERACTION_TIMEOUT_MS) ||
                    waitForResource(ID_REMOVE_PERUSHIM, ADAPTIVE_INSTALL_TIMEOUT_MS),
            )
            assertTrue(
                "notes pack did not finish installing",
                waitForResource(ID_REMOVE_PERUSHIM, ADAPTIVE_INSTALL_TIMEOUT_MS),
            )
            launchReader(perekId = perekId)
            assertTrue("companion pane did not return", waitForResource(ID_COMPANION_PANE, ADAPTIVE_CONTENT_TIMEOUT_MS))
        }
        if (!device.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_COMPANION_READING))) {
            assertTrue(
                "perushim selector did not load",
                waitForResource(ID_PERUSH_CHECKBOX, ADAPTIVE_CONTENT_TIMEOUT_MS),
            )
            val checkbox = checkNotNull(device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_PERUSH_CHECKBOX)))
            if (!checkbox.isChecked) {
                checkbox.click()
            }
            if (device.hasObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, ID_COMPANION_TOGGLE))) {
                clickResource(ID_COMPANION_TOGGLE)
            }
        }
        assertTrue(
            "docked companion commentary reading did not render",
            waitForResource(ID_COMPANION_READING, ADAPTIVE_CONTENT_TIMEOUT_MS),
        )
    }
}

/** Scrolls [containerId] downward until [firstItemText] is off-screen and returns the new topmost text. */
internal fun AdaptiveDeviceHarness.scrollUntilFirstItemLeaves(
    containerId: String,
    firstItemText: String,
    textPrefix: String,
): String {
    val bounds = requireBounds(containerId, ADAPTIVE_CONTENT_TIMEOUT_MS)
    val margin = (bounds.height() / SWIPE_MARGIN_DIVISOR).coerceAtLeast(1)
    val startY = bounds.bottom - margin
    val endY = bounds.top + margin
    repeat(MAX_SCROLL_ATTEMPTS) {
        device.swipe(bounds.centerX(), startY, bounds.centerX(), endY, SWIPE_STEPS)
        SystemClock.sleep(SETTLE_SLEEP_MS)
        val labels = visibleTextsInBounds(bounds, textPrefix)
        if (labels.isNotEmpty() && firstItemText !in labels) {
            return labels.first()
        }
    }
    error("$firstItemText remained visible in $containerId after scrolling")
}

/** Scrolls [containerId] downward until its initial topmost text item leaves the viewport. */
internal fun AdaptiveDeviceHarness.scrollContainerUntilFirstTextLeaves(containerId: String): Pair<String, String> {
    val bounds = requireBounds(containerId, ADAPTIVE_CONTENT_TIMEOUT_MS)
    val initial = visibleContainerTexts(containerId, bounds)
    assertTrue("no text items visible in $containerId", initial.isNotEmpty())
    val firstText = initial.first()
    val margin = (bounds.height() / SWIPE_MARGIN_DIVISOR).coerceAtLeast(1)
    val startY = bounds.bottom - margin
    val endY = bounds.top + margin
    repeat(MAX_SCROLL_ATTEMPTS) {
        device.swipe(bounds.centerX(), startY, bounds.centerX(), endY, SWIPE_STEPS)
        SystemClock.sleep(SETTLE_SLEEP_MS)
        val labels = visibleContainerTexts(containerId, bounds)
        if (labels.isNotEmpty() && firstText !in labels) {
            return firstText to labels.first()
        }
    }
    error("$firstText remained visible in $containerId after scrolling")
}

/** Returns visible non-blank text nodes inside [containerId] bounded by [bounds], top to bottom. */
internal fun AdaptiveDeviceHarness.visibleContainerTexts(containerId: String, bounds: Rect): List<String> {
    val container = device.findObject(By.res(ADAPTIVE_AUTOMATION_PACKAGE, containerId)) ?: return emptyList()
    return container.findObjects(By.text(NON_BLANK_PATTERN))
        .filter { node ->
            val rect = node.visibleBounds
            !rect.isEmpty && Rect.intersects(bounds, rect)
        }
        .sortedBy { it.visibleBounds.top }
        .mapNotNull(UiObject2::getText)
        .filter(String::isNotBlank)
        .distinct()
}

private val NON_BLANK_PATTERN: Pattern = Pattern.compile(".*\\S.*", Pattern.DOTALL)

/** Returns visible accessibility text nodes starting with [prefix] inside [bounds], top to bottom. */
internal fun AdaptiveDeviceHarness.visibleTextsInBounds(bounds: Rect, prefix: String): List<String> =
    device.findObjects(By.textStartsWith(prefix))
        .filter { node ->
            val rect = node.visibleBounds
            !rect.isEmpty && Rect.intersects(bounds, rect)
        }
        .sortedBy { it.visibleBounds.top }
        .mapNotNull(UiObject2::getText)
        .distinct()

/** Parses `cmd device_state print-states` for foldable posture identifiers. */
internal fun UiDevice.parseDeviceStateIds(): DeviceStateIds {
    val output = executeShellCommand("cmd device_state print-states")
    fun stateId(name: String): Int? =
        Regex("""identifier=(\d+),\s*name='$name'""").find(output)?.groupValues?.get(1)?.toIntOrNull()
    return DeviceStateIds(
        closed = stateId("CLOSED"),
        halfOpened = stateId("HALF_OPENED"),
        opened = stateId("OPENED"),
    )
}

/** Seeds a deterministic offline `starter_cache.json` with scrollable articles for [perekId]. */
internal fun Context.withSeededStarterArticles(
    perekId: Int = ADAPTIVE_TEST_PEREK_ID,
    count: Int = DEFAULT_ARTICLE_COUNT,
    withDetail: Boolean = false,
    block: (firstArticleTitle: String, articlePrefix: String) -> Unit,
) {
    val cacheFile = File(filesDir, StarterSnapshotCache.CACHE_FILE_NAME)
    val backup = cacheFile.takeIf(File::isFile)?.readText()
    val detailBackup = if (withDetail) seedFirstArticleDetail(perekId) else null
    val counters = List(PEREK_COUNT) { index -> if (index + 1 == perekId) count else 0 }
    val articles = List(count) { index ->
        val number = index + 1
        GetStarterOperation.StarterArticle(
            id = 90_000 + number,
            perekId = perekId,
            authorId = 1,
            abstract = "<p>תקציר למאמר $number לבדיקת גלילה רציפה.</p>",
            name = "$ARTICLE_PREFIX$number",
            priority = number,
            revision = if (withDetail && number == 1) DETAIL_REVISION else null,
        )
    }
    val payload = GetStarterOperation.ResponseData(
        starter = GetStarterOperation.StarterSnapshot(
            revision = "adaptive-test-1",
            authors = listOf(ReaderAuthor(id = 1, articlesCount = count, details = "רב בדיקה", name = "הרב בודק")),
            articles = articles,
            perekArticlesCounters = counters,
            articleHebrewDateOverrides = emptyList(),
            perekIllustrations = emptyList(),
        ),
    )
    try {
        cacheFile.writeText(GraphQLJson.format.encodeToString(GetStarterOperation.ResponseData.serializer(), payload))
        block("${ARTICLE_PREFIX}1", ARTICLE_PREFIX)
    } finally {
        if (withDetail) {
            val store = SqliteArticleContentStore(filesDir)
            if (detailBackup == null) store.delete(FIRST_ARTICLE_ID) else store.put(FIRST_ARTICLE_ID, detailBackup)
        }
        if (backup != null) {
            cacheFile.writeText(backup)
        } else {
            cacheFile.delete()
        }
    }
}

/** Seeds the first fixture article's full body and returns the prior cache row for restoration. */
private fun Context.seedFirstArticleDetail(perekId: Int): ArticleContentCache.Row? {
    val store = SqliteArticleContentStore(filesDir)
    val backup = store.get(FIRST_ARTICLE_ID)
    val paragraphs = (1..DETAIL_PARAGRAPH_COUNT).joinToString(separator = "") { number ->
        "<p>גוף מאמר הבדיקה קטע $number מרחיב את המסמך כדי לאפשר גלילה ומדידת שחזור מיקום.</p>"
    }
    ArticleContentCache(store).write(
        ArticleByIdOperation.ArticleDetail(
            id = FIRST_ARTICLE_ID,
            perekId = perekId,
            authorId = 1,
            abstract = "<p>תקציר למאמר 1 לבדיקת גלילה רציפה.</p>",
            articleContent = paragraphs,
            name = "${ARTICLE_PREFIX}1",
            priority = 1,
            revision = DETAIL_REVISION,
            readingMetric = null,
            progressUnits = emptyList(),
        ),
        expected = DETAIL_REVISION,
    )
    return backup
}

/** Runs [block] after applying `wm size` and always restores the native display size. */
internal fun UiDevice.withDisplaySize(widthPx: Int, heightPx: Int, block: () -> Unit) {
    executeShellCommand("wm size ${widthPx}x${heightPx}")
    try {
        block()
    } finally {
        executeShellCommand("wm size reset")
    }
}

/** Runs [block] under a `cmd device_state` override and always resets device state afterward. */
internal fun UiDevice.withDeviceState(stateId: Int, block: () -> Unit) {
    executeShellCommand("cmd device_state state $stateId")
    try {
        block()
    } finally {
        executeShellCommand("cmd device_state state reset")
    }
}

/** Runs [block] with radios disabled so seeded offline caches cannot be replaced mid-test. */
internal inline fun UiDevice.withoutStarterRefresh(block: () -> Unit) {
    val radios = mapOf("wifi" to "wifi_on", "data" to "mobile_data")
    val enabled = radios.filterValues { executeShellCommand("settings get global $it").trim() == "1" }.keys
    try {
        radios.keys.forEach { executeShellCommand("svc $it disable") }
        block()
    } finally {
        enabled.forEach { executeShellCommand("svc $it enable") }
    }
}
