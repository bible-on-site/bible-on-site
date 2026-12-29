package com.tanah.daily929.dev

import android.app.Instrumentation
import android.content.Intent
import android.net.Uri
import android.text.Spanned
import android.text.style.ClickableSpan
import android.view.View
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.tanah.daily929.dev.links.AppLink
import com.tanah.daily929.dev.reader.ui.perushim.CommentaryHtmlRenderer
import com.tanah.daily929.dev.reader.ui.perushim.PerushimLinkRouter
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicReference
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

/** Integration coverage of rendered HTML link activation and conservative content routing. */
@RunWith(AndroidJUnit4::class)
class TextDisplayImplementationParityUiAutomatorTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val browser = BrowserIntentRecorder()

    /** Starts interception before the renderer under test dispatches browser links. */
    @Before
    fun interceptBrowser() {
        instrumentation.addMonitor(browser)
    }

    /** Restores normal activity dispatch after each link-routing check. */
    @After
    fun stopInterceptingBrowser() {
        instrumentation.removeMonitor(browser)
    }

    /** Native, browser-bound, and forbidden links keep their distinct routes through the shared HTML renderer. */
    @Test
    fun renderedContentLinksRouteByClassification() {
        val openedPerek = AtomicReference<AppLink.Target?>()
        val openedPedia = AtomicReference<String?>()
        val router = PerushimLinkRouter(
            context,
            onOpenPerek = { openedPerek.set(it) },
            onOpenPedia = { openedPedia.set(it) },
        )
        val rendered = CommentaryHtmlRenderer.render(
            context,
            """
            <p><a href="/929/42#pasuk-3">פרק מקושר</a>
            <a href="/pedia/fixture-entry">ערך מקושר</a>
            <a href="https://example.com/source">מקור חיצוני</a>
            <a href="file:///etc/passwd">קישור אסור</a></p>
            """.trimIndent(),
            router::route,
        ) as Spanned

        clickLink(rendered, "פרק מקושר")
        assertEquals(AppLink.Target(42, pasukNumber = 3), openedPerek.get())
        assertEquals(emptyList<Uri?>(), browser.uris())

        clickLink(rendered, "ערך מקושר")
        assertEquals("fixture-entry", openedPedia.get())
        assertEquals(emptyList<Uri?>(), browser.uris())

        clickLink(rendered, "מקור חיצוני")
        assertEquals(listOf(Uri.parse("https://example.com/source")), browser.uris())

        clickLink(rendered, "קישור אסור")
        assertEquals(listOf(Uri.parse("https://example.com/source")), browser.uris())
    }

    private fun clickLink(rendered: Spanned, label: String) {
        val start = rendered.toString().indexOf(label)
        check(start >= 0) { "Missing rendered link label $label in ${rendered.toString()}" }
        val link = rendered.getSpans(start, start + label.length, ClickableSpan::class.java).single()
        link.onClick(View(context))
        instrumentation.waitForIdleSync()
    }
}

/** Records external browser launches without opening a browser activity. */
private class BrowserIntentRecorder : Instrumentation.ActivityMonitor() {
    private val intents = CopyOnWriteArrayList<Intent>()

    override fun onStartActivity(intent: Intent): Instrumentation.ActivityResult? {
        if (intent.action != Intent.ACTION_VIEW) return null
        intents += intent
        return Instrumentation.ActivityResult(0, null)
    }

    fun uris(): List<Uri?> = intents.map { it.data }
}
