package com.tanah.daily929.dev.analytics

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Exactly-once logical-visit lifecycle coverage, including restoration and stale async completion. */
class AnalyticsVisitTest {
    /** Clears the process-wide analytics edge after each host test. */
    @After
    fun resetAnalytics() = AndroidAnalytics.resetForTests()

    /** A visit emits once per key, may emit when returning to a key, and retries unresolved metadata. */
    @Test
    fun `visit emits once per key allows key return and unresolved retry`() {
        val events = mutableListOf<AnalyticsScreen>()
        val visit = AnalyticsVisit<Int> { events += it }
        visit.begin()

        visit.report(1) { null }
        assertTrue(events.isEmpty())
        visit.report(1) { AnalyticsScreens.forPerek(1, PEREK_1_SOURCE) }
        visit.report(1) { AnalyticsScreens.forPerek(1, PEREK_1_SOURCE) }
        visit.report(2) { AnalyticsScreens.forPerek(2, "בראשית ב") }
        visit.report(1) { AnalyticsScreens.forPerek(1, PEREK_1_SOURCE) }

        assertEquals(listOf("/929/1", "/929/2", "/929/1"), events.map { it.screenClass })
    }

    /** Ending or superseding a logical visit invalidates stale async continuations. */
    @Test
    fun `visit generation invalidates hidden and superseded continuations`() {
        val visit = AnalyticsVisit<Int> {}
        val first = visit.begin()
        visit.end()
        assertFalse(visit.isCurrent(first))
        val second = visit.begin()
        assertFalse(visit.isCurrent(first))
        assertTrue(visit.isCurrent(second))
    }

    /** Initial reader reporting waits for restored articles visibility and then reports that final state. */
    @Test
    fun `perek initial report waits for restored articles visibility`() {
        val posted = mutableListOf<() -> Unit>()
        val events = mutableListOf<AnalyticsScreen>()
        val analytics = PerekReaderAnalytics(
            post = { posted += it },
            perekSource = { if (it == 330) PEREK_330_SOURCE else PEREK_335_SOURCE },
            emit = { events += it },
        )

        analytics.begin()
        analytics.onPerekDisplayed(330)
        analytics.onArticlesVisibilityChanged(true)
        assertTrue(events.isEmpty())
        posted.single().invoke()

        assertEquals(1, events.size)
        assertEquals(READER_ARTICLES_TYPE, events.single().screenClass)
        assertEquals(READER_ARTICLES_TYPE, events.single().screenType)
        assertEquals(PEREK_SCOPE, events.single().parameters?.get(LIST_SCOPE_KEY))
        assertEquals(330, events.single().parameters?.get(PEREK_ID_KEY))
    }

    /** Deep-link, swipe, articles open and close produce the exact underlying logical sequence once. */
    @Test
    fun `perek reports deep link swipe panel and back exactly once`() {
        val posted = mutableListOf<() -> Unit>()
        val events = mutableListOf<AnalyticsScreen>()
        val analytics = PerekReaderAnalytics(
            post = { posted += it },
            perekSource = { if (it == 330) PEREK_330_SOURCE else PEREK_335_SOURCE },
            emit = { events += it },
        )

        analytics.begin()
        analytics.onPerekDisplayed(330)
        posted.removeFirst().invoke()
        analytics.onPerekDisplayed(330)
        analytics.onPerekDisplayed(335)
        posted.removeFirst().invoke()
        analytics.onArticlesVisibilityChanged(true)
        posted.removeFirst().invoke()
        analytics.onArticlesVisibilityChanged(true)
        analytics.onArticlesVisibilityChanged(false)
        posted.removeFirst().invoke()

        assertEquals(
            listOf("/929/330", "/929/335", READER_ARTICLES_TYPE, "/929/335"),
            events.map { it.screenClass },
        )
        assertEquals(
            listOf(PEREK_PAGE_TYPE, PEREK_PAGE_TYPE, READER_ARTICLES_TYPE, PEREK_PAGE_TYPE),
            events.map { it.screenType },
        )
        assertEquals(330, events[0].parameters?.get(PEREK_ID_KEY))
        assertEquals(335, events[1].parameters?.get(PEREK_ID_KEY))
        assertEquals(PEREK_SCOPE, events[2].parameters?.get(LIST_SCOPE_KEY))
    }

    /** Phantom perek zero and a stale initial continuation never emit a screen view. */
    @Test
    fun `perek never reports phantom zero or a stale initial completion`() {
        val posted = mutableListOf<() -> Unit>()
        val events = mutableListOf<AnalyticsScreen>()
        val analytics = PerekReaderAnalytics(
            post = { posted += it },
            perekSource = { null },
            emit = { events += it },
        )

        analytics.begin()
        analytics.onPerekDisplayed(0)
        analytics.end()
        posted.single().invoke()

        assertTrue(events.isEmpty())
    }

    /** Same-session recreation suppresses only the first unchanged restored logical screen. */
    @Test
    fun `configuration recreation suppresses only the first unchanged restored screen`() {
        val events = mutableListOf<Map<String, Any>>()
        AndroidAnalytics.configureForTests {
            ScreenViewEmitter { events += it }
        }
        val screen = AnalyticsScreens.forPerek(330, PEREK_330_SOURCE)

        AndroidAnalytics.noteShellSession("activity")
        AndroidAnalytics.report(screen)
        AndroidAnalytics.noteShellSession("activity")
        AndroidAnalytics.report(screen)
        AndroidAnalytics.report(screen)
        AndroidAnalytics.noteShellSession("new-process")
        AndroidAnalytics.report(screen)

        assertEquals(3, events.size)
    }

    private companion object {
        const val PEREK_1_SOURCE = "בראשית א"
        const val PEREK_330_SOURCE = "מלכים ב כא"
        const val PEREK_335_SOURCE = "ישעיהו א"
        const val READER_ARTICLES_TYPE = "ReaderArticles"
        const val PEREK_PAGE_TYPE = "PerekPage"
        const val PEREK_SCOPE = "perek"
        const val LIST_SCOPE_KEY = "list_scope"
        const val PEREK_ID_KEY = "perek_id"
    }
}
