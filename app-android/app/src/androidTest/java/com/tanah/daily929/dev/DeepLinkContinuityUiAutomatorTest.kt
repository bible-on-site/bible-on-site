package com.tanah.daily929.dev

import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.By
import androidx.test.uiautomator.BySelector
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Exercises package-scoped web intents and reader recreation continuity against the internal product shell. */
@RunWith(AndroidJUnit4::class)
class DeepLinkContinuityUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val device = UiDevice.getInstance(instrumentation)

    /** Both warm links retarget the cold launch's activity without creating another. */
    @Test
    fun coldLinkAndWarmRetargetsLandInTheReaderWithoutReplacingIt() {
        launch("https://xn--febl3a.com/929/154?pasuk=3", Intent.FLAG_ACTIVITY_CLEAR_TASK)
        assertReaderPosition("דברים א", "ג ")
        val reader = instrumentation.resumedActivity()
        assertNotNull("The internal activity did not resume after the cold link", reader)

        assertTrue("Home did not background the reader", device.pressHome())
        assertTrue(
            "The reader window was still visible after Home",
            device.wait(Until.gone(By.res(AUTOMATION_PACKAGE, "PerekSource")), CONTENT_TIMEOUT_MS) == true,
        )
        launch("https://xn--febl3a.co.il/929/11?pasuk=5")
        assertReaderPosition("בראשית יא", "ה ")
        assertSame("The background retarget replaced the reader activity", reader, instrumentation.resumedActivity())

        launch("https://xn--febl3a.com/929/12?pasuk=4")
        assertReaderPosition("בראשית יב", "ד ")
        assertSame("The foreground retarget replaced the reader activity", reader, instrumentation.resumedActivity())
    }

    /** Explicit recreation restores logical selection and the reader-owned article mode in place. */
    @Test
    fun recreationRestoresSelectionAndReaderArticlesInPlace() {
        launch("https://xn--febl3a.co.il/929/11", Intent.FLAG_ACTIVITY_CLEAR_TASK)
        val pasukSelector = By.res(AUTOMATION_PACKAGE, ID_PASUK_TEXT)
        assertTrue(
            "scripture did not load",
            device.wait(Until.hasObject(pasukSelector), STARTUP_TIMEOUT_MS) == true,
        )
        device.findObject(pasukSelector).longClick()
        assertTrue("selection bar did not open", hasResource(ID_SELECTION_BAR, CONTENT_TIMEOUT_MS))
        device.findObject(By.res(AUTOMATION_PACKAGE, ID_ARTICLES_BUTTON)).click()
        assertTrue("reader articles did not open", hasResource(ID_READER_ARTICLES_VIEW, CONTENT_TIMEOUT_MS))

        val original = checkNotNull(instrumentation.resumedActivity()) { "reader activity did not resume" }
        val recreated = checkNotNull(instrumentation.recreateAndAwaitResumed(original, STARTUP_TIMEOUT_MS)) {
            "reader activity did not resume after recreation"
        }
        assertNotSame("recreation reused the destroyed activity instance", original, recreated)
        assertTrue(
            "logical pasuk selection did not survive recreation",
            device.wait(
                Until.hasObject(
                    By.res(AUTOMATION_PACKAGE, "SelectionCountLabel").text("1 פסוקים נבחרו"),
                ),
                CONTENT_TIMEOUT_MS,
            ) == true,
        )
        assertTrue(
            "reader article mode did not survive recreation",
            hasResource(ID_READER_ARTICLES_VIEW, CONTENT_TIMEOUT_MS),
        )
    }

    private fun hasResource(resourceId: String, timeoutMs: Long): Boolean =
        device.wait(Until.hasObject(By.res(AUTOMATION_PACKAGE, resourceId)), timeoutMs) == true

    private fun launch(url: String, flags: Int = 0) {
        // Package scope exercises the intent filter without changing device App Links defaults.
        context.startActivity(
            Intent(Intent.ACTION_VIEW, Uri.parse(url))
                .setPackage(context.packageName)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or flags),
        )
    }

    private fun assertReaderPosition(chapter: String, pasukPrefix: String) {
        val chapterSelector = By.res(AUTOMATION_PACKAGE, "PerekSource").text(chapter)
        assertTrue(
            "Reader did not show $chapter",
            device.wait(Until.hasObject(chapterSelector), STARTUP_TIMEOUT_MS) == true,
        )
        assertTrue(
            "Reader did not land on pasuk ${pasukPrefix.trim()} in $chapter",
            waitForTopPasuk(chapterSelector, pasukPrefix),
        )
    }

    private fun waitForTopPasuk(chapterSelector: BySelector, prefix: String): Boolean {
        val pasukSelector = By.res(AUTOMATION_PACKAGE, "PasukText")
        val deadline = SystemClock.uptimeMillis() + CONTENT_TIMEOUT_MS
        while (SystemClock.uptimeMillis() < deadline) {
            val chromeBottom = device.findObject(chapterSelector)?.visibleBounds?.bottom
            if (chromeBottom != null) {
                // Accessibility bounds include text covered by the floating title bar.
                val topmost = device.findObjects(pasukSelector)
                    .filter { !it.visibleBounds.isEmpty && it.visibleBounds.bottom > chromeBottom }
                    .minByOrNull { it.visibleBounds.top }
                if (topmost?.text?.startsWith(prefix) == true) return true
            }
            SystemClock.sleep(VISIBLE_POLL_MS)
        }
        return false
    }

    private companion object {
        private const val AUTOMATION_PACKAGE = "com.tanah.daily929"
        private const val ID_PASUK_TEXT = "PasukText"
        private const val ID_SELECTION_BAR = "SelectionBar"
        private const val ID_ARTICLES_BUTTON = "ArticlesButton"
        private const val ID_READER_ARTICLES_VIEW = "ReaderArticlesView"
        private const val STARTUP_TIMEOUT_MS = 30_000L
        private const val CONTENT_TIMEOUT_MS = 20_000L
        private const val VISIBLE_POLL_MS = 100L
    }
}
