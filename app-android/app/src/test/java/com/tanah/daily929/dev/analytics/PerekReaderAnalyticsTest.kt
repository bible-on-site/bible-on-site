package com.tanah.daily929.dev.analytics

import org.junit.Assert.assertEquals
import org.junit.Test

/** Logical exactly-once coverage for scripture/article-panel reader reporting. */
class PerekReaderAnalyticsTest {
    /** Initial restoration that leaves scripture visible emits one perek after launch settling. */
    @Test
    fun `initially closed panel emits one initial perek`() {
        val fixture = Fixture()

        fixture.analytics.begin()
        fixture.analytics.onPerekDisplayed(11)
        fixture.analytics.onArticlesVisibilityChanged(false)
        assertEquals(emptyList<String>(), fixture.screenClasses())

        fixture.pump()
        assertEquals(listOf(PEREK_11_PATH), fixture.screenClasses())
        assertEquals(listOf("PerekPage"), fixture.screenTypes())
    }

    /** A restored open panel, not the occluded scripture beneath it, is the initial visible surface. */
    @Test
    fun `initially open panel emits only the panel`() {
        val fixture = Fixture()

        fixture.analytics.begin()
        fixture.analytics.onPerekDisplayed(11)
        fixture.analytics.onArticlesVisibilityChanged(true)
        fixture.pump()

        assertEquals(listOf(READER_ARTICLES_TYPE), fixture.screenClasses())
        assertEquals(listOf(READER_ARTICLES_TYPE), fixture.screenTypes())
        assertEquals(listOf("perek"), fixture.events.map { it.parameters?.get("list_scope") })
        assertEquals(listOf(11), fixture.events.map { it.parameters?.get("perek_id") })
    }

    /** Swipes and panel transitions emit one logical event for each distinct visible state. */
    @Test
    fun `swipe and panel transitions emit each visible state once`() {
        val fixture = Fixture()
        fixture.analytics.begin()
        fixture.analytics.onPerekDisplayed(11)
        fixture.pump()

        fixture.analytics.onPerekDisplayed(12)
        fixture.pump()
        fixture.analytics.onArticlesVisibilityChanged(true)
        fixture.pump()
        fixture.analytics.onArticlesVisibilityChanged(true)
        fixture.pump()
        fixture.analytics.onArticlesVisibilityChanged(false)
        fixture.pump()
        fixture.analytics.onPerekDisplayed(12)
        fixture.pump()

        assertEquals(
            listOf(PEREK_11_PATH, PEREK_12_PATH, READER_ARTICLES_TYPE, PEREK_12_PATH),
            fixture.screenClasses(),
        )
    }

    /** A perek change while the panel remains open is a new panel scope, then close reveals that same perek once. */
    @Test
    fun `perek changes inside the open panel emit scoped panel states`() {
        val fixture = Fixture()
        fixture.analytics.begin()
        fixture.analytics.onPerekDisplayed(11)
        fixture.pump()

        fixture.analytics.onArticlesVisibilityChanged(true)
        fixture.pump()
        fixture.analytics.onPerekDisplayed(12)
        fixture.pump()
        fixture.analytics.onPerekDisplayed(12)
        fixture.pump()
        fixture.analytics.onArticlesVisibilityChanged(false)
        fixture.pump()

        assertEquals(
            listOf(PEREK_11_PATH, READER_ARTICLES_TYPE, READER_ARTICLES_TYPE, PEREK_12_PATH),
            fixture.screenClasses(),
        )
        assertEquals(listOf(11, 11, 12, 12), fixture.events.map { it.parameters?.get("perek_id") })
    }

    /** Closing the panel and retargeting in one deep-link turn emits only the final scripture state. */
    @Test
    fun `same turn panel close and deep link retarget emits only the final perek`() {
        val fixture = Fixture()
        fixture.analytics.begin()
        fixture.analytics.onPerekDisplayed(11)
        fixture.pump()
        fixture.analytics.onArticlesVisibilityChanged(true)
        fixture.pump()

        fixture.analytics.onArticlesVisibilityChanged(false)
        fixture.analytics.onPerekDisplayed(12)
        fixture.pump()

        assertEquals(
            listOf(PEREK_11_PATH, READER_ARTICLES_TYPE, PEREK_12_PATH),
            fixture.screenClasses(),
        )
    }

    /** Ending the surface invalidates a pending launch callback without throwing or emitting. */
    @Test
    fun `ending before the deferred initial report suppresses the stale launch`() {
        val fixture = Fixture()

        fixture.analytics.begin()
        fixture.analytics.onPerekDisplayed(11)
        fixture.analytics.end()
        fixture.pump()

        assertEquals(emptyList<String>(), fixture.screenClasses())
    }


    /** A reader-hosted detail self-reports; closing it returns to the panel as a new visible list state. */
    @Test
    fun `reader hosted detail suppresses panel ownership and close reports the list again`() {
        val fixture = Fixture()
        fixture.analytics.begin()
        fixture.analytics.onPerekDisplayed(11)
        fixture.pump()

        fixture.analytics.onArticlesVisibilityChanged(true)
        fixture.pump()
        fixture.analytics.onArticleDetailVisibilityChanged(true)
        fixture.pump()
        fixture.analytics.onArticleDetailVisibilityChanged(false)
        fixture.pump()

        assertEquals(
            listOf(PEREK_11_PATH, READER_ARTICLES_TYPE, READER_ARTICLES_TYPE),
            fixture.screenClasses(),
        )
    }

    /** A restored reader-hosted detail owns the initial panel, so the reader never emits a false list row. */
    @Test
    fun `initially restored reader hosted detail emits no reader panel row`() {
        val fixture = Fixture()

        fixture.analytics.begin()
        fixture.analytics.onPerekDisplayed(11)
        fixture.analytics.onArticlesVisibilityChanged(true)
        fixture.analytics.onArticleDetailVisibilityChanged(true)
        fixture.pump()

        assertEquals(emptyList<String>(), fixture.screenClasses())
    }


    /** Detail ownership settling is atomic: an invisible open/close transition cannot duplicate the underlying list. */
    @Test
    fun `same turn reader hosted detail round trip does not duplicate the list`() {
        val fixture = Fixture()
        fixture.analytics.begin()
        fixture.analytics.onPerekDisplayed(11)
        fixture.pump()
        fixture.analytics.onArticlesVisibilityChanged(true)
        fixture.pump()

        fixture.analytics.onArticleDetailVisibilityChanged(true)
        fixture.analytics.onArticleDetailVisibilityChanged(false)
        fixture.pump()

        assertEquals(listOf(PEREK_11_PATH, READER_ARTICLES_TYPE), fixture.screenClasses())
    }

    /** Closing the panel while a detail remains saved reports scripture once, with no duplicate when detail closes. */
    @Test
    fun `closing the panel around a retained detail still reports scripture once`() {
        val fixture = Fixture()
        fixture.analytics.begin()
        fixture.analytics.onPerekDisplayed(11)
        fixture.pump()
        fixture.analytics.onArticlesVisibilityChanged(true)
        fixture.pump()
        fixture.analytics.onArticleDetailVisibilityChanged(true)
        fixture.pump()

        fixture.analytics.onArticlesVisibilityChanged(false)
        fixture.pump()
        fixture.analytics.onArticleDetailVisibilityChanged(false)
        fixture.pump()

        assertEquals(listOf(PEREK_11_PATH, READER_ARTICLES_TYPE, PEREK_11_PATH), fixture.screenClasses())
    }

    private class Fixture {
        private val posted = ArrayDeque<() -> Unit>()
        val events = mutableListOf<AnalyticsScreen>()
        val analytics = PerekReaderAnalytics(
            post = { action -> posted.addLast(action) },
            perekSource = { "בראשית יא" },
            emit = { events.add(it) },
        )

        fun pump() {
            while (posted.isNotEmpty()) {
                posted.removeFirst().invoke()
            }
        }

        fun screenClasses() = events.map { it.screenClass }
        fun screenTypes() = events.map { it.screenType }
    }

    private companion object {
        const val PEREK_11_PATH = "/929/11"
        const val PEREK_12_PATH = "/929/12"
        const val READER_ARTICLES_TYPE = "ReaderArticles"
    }
}
