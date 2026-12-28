package com.tanah.daily929.dev.search

import com.tanah.daily929.dev.preferences.InMemoryPreferenceStore
import com.tanah.daily929.dev.search.index.FixtureDocLocation
import com.tanah.daily929.dev.search.index.FixtureFingerprints
import com.tanah.daily929.dev.search.index.FixtureIndexDoc
import com.tanah.daily929.dev.search.index.SearchIndexFixtures
import com.tanah.daily929.dev.search.index.SearchIndexTestText
import com.tanah.daily929.dev.search.index.notesFingerprint
import com.tanah.daily929.dev.search.index.versesFingerprint
import com.tanah.daily929.dev.search.index.withSearchIndexFixture
import com.tanah.daily929.dev.search.ui.SearchResultWindow
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

internal class SearchControllerResultWindowTest {
    @Test
    fun `collects a bounded ranked result window only when requested`() {
        val controller = resultWindowController()
        controller.search("שלום")
        val firstPage = checkNotNull(controller.latestPublication).results.map { it.title }

        controller.search("שלום", includeResultWindow = true)
        val pooled = checkNotNull(controller.latestPublication).results.map { it.title }

        assertEquals(5, firstPage.size)
        assertEquals(50, pooled.size)
        assertEquals(firstPage, pooled.take(firstPage.size))
        assertEquals(5, controller.resultsLimit)
    }

    @Test
    fun `replaces the result window for cancelled and empty searches`() {
        val controller = resultWindowController()
        controller.search("שלום", includeResultWindow = true)
        controller.cancelSearch()
        assertNull(controller.latestPublication)

        controller.search("צירוף שאינו קיים", includeResultWindow = true)
        assertTrue(checkNotNull(controller.latestPublication).results.isEmpty())
    }

    @Test
    fun `generation window keeps exact pasuk matches ahead of newly admitted prefixes`() =
        withSearchIndexFixture { fixture ->
            val phrase = "בראשית"
            (1..8).forEach { fixture.addVerse(it, 1, it, "${phrase}ה") }
            (9..20).forEach { fixture.addVerse(it, 1, it, phrase) }
            fixture.writeTanah()
            val engine = fixture.engine()
            try {
                val services = object : SearchServices by PipelineFakeServices() {
                    override val indexEngine = engine
                }
                val controller = SearchController(
                    worker = { it.run() },
                    servicesFactory = { services },
                    history = GlobalSearchHistory(InMemoryPreferenceStore()),
                ).apply {
                    sorting = SearchSort.GENERATION
                    SearchKind.entries.forEach { filters.setKindEnabled(it, it == SearchKind.PASUK) }
                }
                controller.search(phrase)
                val firstPage = checkNotNull(controller.latestPublication).results.filterIsInstance<PasukSearchResult>()
                assertEquals((9..18).toList(), firstPage.map { it.pasukNumber })

                controller.search(phrase, includeResultWindow = true)
                val pooled = checkNotNull(controller.latestPublication).results.filterIsInstance<PasukSearchResult>()
                assertEquals((9..20).toList() + (1..8).toList(), pooled.map { it.pasukNumber })
            } finally {
                engine.close()
            }
        }

    @Test
    fun `generation window shows paging-only pesukim before commentary at the cap`() =
        withSearchIndexFixture { fixture ->
            val phrase = SearchIndexTestText.OPENING_WORD
            val verses = (1..20).map { number ->
                val text = if (number <= 8) "${phrase}ה" else phrase
                fixture.addVerse(number, 1, number, text)
                FixtureIndexDoc(number.toLong(), text, text, FixtureDocLocation(1, number, 0, 1))
            }
            fixture.writeTanah()
            fixture.writeNotes()
            val staged = File(fixture.directory, SearchIndexTestText.DELIVERED_FILE)
            SearchIndexFixtures.createDeliveredIndex(
                staged,
                fingerprints = FixtureFingerprints(versesFingerprint(), notesFingerprint()),
                slimNotes = false,
                versesDocs = verses,
                notesDocs = (1..38).map {
                    FixtureIndexDoc(it.toLong(), phrase, phrase, FixtureDocLocation(it, 1, 7, 1))
                },
            )
            fixture.sources.stagedPath = staged.absolutePath
            val engine = fixture.engine()
            try {
                val services = object : SearchServices by PipelineFakeServices() {
                    override val indexEngine = engine
                }
                val controller = SearchController(
                    worker = { it.run() },
                    servicesFactory = { services },
                    history = GlobalSearchHistory(InMemoryPreferenceStore()),
                ).apply {
                    sorting = SearchSort.GENERATION
                    SearchKind.entries.forEach {
                        filters.setKindEnabled(it, it == SearchKind.PASUK || it == SearchKind.PERUSH)
                    }
                }
                controller.search(phrase, includeResultWindow = true)
                val pooled = checkNotNull(controller.latestPublication).results
                val firstPage = SearchResultWindow.start(controller.resultsLimit)
                assertEquals((9..18).toList(), pooled.take(firstPage.size).filterIsInstance<PasukSearchResult>()
                    .map { it.pasukNumber })
                val secondPage = firstPage.grow(pooled.size)
                assertEquals((9..20).toList() + (1..8).toList(), pooled.take(secondPage.size)
                    .filterIsInstance<PasukSearchResult>().map { it.pasukNumber })
                assertEquals(50, pooled.size)
                assertEquals(30, pooled.drop(secondPage.size).count { it is PerushSearchResult })
            } finally {
                engine.close()
            }
        }

    @Test
    fun `generation window keeps exact commentary ahead of older prefix commentary at the cap`() =
        withSearchIndexFixture { fixture ->
            val phrase = SearchIndexTestText.OPENING_WORD
            val verses = (1..20).map { number ->
                fixture.addVerse(number, 1, number, phrase)
                FixtureIndexDoc(number.toLong(), phrase, phrase, FixtureDocLocation(1, number, 0, 1))
            }
            fixture.writeTanah()
            fixture.writeNotes()
            val staged = File(fixture.directory, SearchIndexTestText.DELIVERED_FILE)
            SearchIndexFixtures.createDeliveredIndex(
                staged,
                fingerprints = FixtureFingerprints(versesFingerprint(), notesFingerprint()),
                slimNotes = false,
                versesDocs = verses,
                notesDocs = (1..50).map { number ->
                    val perushId = if (number <= 20) 7 else 8
                    val text = if (perushId == 7) "${phrase}ים" else phrase
                    FixtureIndexDoc(number.toLong(), text, text, FixtureDocLocation(number, 1, perushId, 1))
                },
            )
            fixture.sources.stagedPath = staged.absolutePath
            val engine = fixture.engine()
            try {
                val services = object : SearchServices by PipelineFakeServices() {
                    override val indexEngine = engine
                    override fun commentaryPriorities(): Map<Int, Int> = mapOf(7 to 1, 8 to 2)
                }
                val controller = SearchController(
                    worker = { it.run() },
                    servicesFactory = { services },
                    history = GlobalSearchHistory(InMemoryPreferenceStore()),
                ).apply {
                    sorting = SearchSort.GENERATION
                    SearchKind.entries.forEach {
                        filters.setKindEnabled(it, it == SearchKind.PASUK || it == SearchKind.PERUSH)
                    }
                }
                controller.search(phrase, includeResultWindow = true)
                val pooled = checkNotNull(controller.latestPublication).results
                assertEquals((1..20).toList(), pooled.take(20).filterIsInstance<PasukSearchResult>()
                    .map { it.pasukNumber })
                assertEquals((21..50).toList(), pooled.drop(20).filterIsInstance<PerushSearchResult>()
                    .map { it.perekId })
            } finally {
                engine.close()
            }
        }
}

private fun resultWindowController(): SearchController {
    val services = PipelineFakeServices().apply {
        authors = (1..60).map { SearchAuthorRow(it, "שלום $it", "", null) }
    }
    return SearchController(
        worker = { it.run() },
        servicesFactory = { services },
        history = GlobalSearchHistory(InMemoryPreferenceStore()),
    ).apply {
        resultsLimit = 5
        SearchKind.entries.forEach { filters.setKindEnabled(it, it == SearchKind.AUTHOR) }
    }
}
