package com.tanah.daily929.dev.search.index

import com.tanah.daily929.dev.content.withTemporaryDirectory
import com.tanah.daily929.dev.search.SearchContentScope
import com.tanah.daily929.dev.search.SearchOrdering
import com.tanah.daily929.dev.search.SearchSort
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * JDBC integration coverage of the search-index engine against real SQLite —
 * the verses build, tiered matching, adoption swap, rejection marker and
 * fingerprint lifecycle all run against the exact SQL the device executes.
 */
internal class SearchIndexEngineTest {
    /** A verse build from the bundled scripture makes pasuk content searchable. */
    @Test
    fun verseBuildMakesPasukContentSearchable() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.FIRST_VERSE)
        fixture.addVerse(2, 1, 2, "והארץ היתה תהו ובהו")
        fixture.writeTanah()
        val engine = fixture.engine()
        val hits = engine.searchVerses(SearchIndexTestText.OPENING_WORD, books = setOf(1))
        assertEquals(1, hits.size)
        assertEquals(1, hits[0].perekId)
        assertEquals(1, hits[0].pasukNumber)
        assertFalse(hits[0].isCommentary)
        assertTrue(hits[0].body.contains(SearchIndexTestText.OPENING_WORD))
        engine.close()
    }

    /** Spelling tolerance only runs when direct tiers found nothing — a typo still hits. */
    @Test
    fun spellingToleranceFindsTypoQueriesOnlyAsFallback() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, "בראשית ברא אלהים את השמים")
        fixture.writeTanah()
        val engine = fixture.engine()
        // One extra trailing letter: exact and prefix tiers find nothing, the
        // fuzzy tier's single-edit budget covers the deletion.
        val fuzzyHits = engine.searchVerses("בראשיתו")
        assertEquals(1, fuzzyHits.size)
        // One same-length substitution — exactly one edit.
        val misspelled = engine.searchVerses("בראשיד")
        assertEquals(1, misspelled.size)
        // Two edits away exceeds the single-edit budget of a five/six-letter term.
        val tooFar = engine.searchVerses("בראשט")
        assertTrue(tooFar.isEmpty())
        engine.close()
    }

    /** Book scoping drops hits outside the selected sefarim. */
    @Test
    fun bookScopingFiltersHits() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.FIRST_VERSE)
        fixture.addVerse(2, 500, 1, "בראשית של ספר אחר", perekSefer = 2)
        fixture.writeTanah()
        val engine = fixture.engine()
        val hits = engine.searchVerses(SearchIndexTestText.OPENING_WORD, books = setOf(1))
        assertEquals(1, hits.size)
        val both = engine.searchVerses(SearchIndexTestText.OPENING_WORD, books = setOf(1, 2))
        assertEquals(2, both.size)
        engine.close()
    }

    /** A fingerprint mismatch rebuilds: changed content generation reimports. */
    @Test
    fun changedGenerationRebuilds() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.FIRST_VERSE)
        fixture.writeTanah(generatedAt = "gen-1")
        val engine = fixture.engine()
        val initial = engine.searchVerses(SearchIndexTestText.GOD_WORD)
        assertEquals(1, initial.size)
        fixture.addVerse(2, 1, 2, "אלהים יראה")
        fixture.writeTanah(generatedAt = "gen-2")
        val hits = engine.searchVerses(SearchIndexTestText.GOD_WORD)
        assertEquals(2, hits.size)
        engine.close()
    }

    /** Notes with no pack degrade to empty rather than erroring. */
    @Test
    fun notesSearchWithoutPackYieldsNoHits() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.FIRST_VERSE)
        fixture.writeTanah()
        val engine = fixture.engine()
        val hits = engine.searchNotes(SearchIndexTestText.OPENING_WORD)
        assertTrue(hits.isEmpty())
        assertFalse(engine.commentaryAvailable)
        engine.close()
    }

    /** Reader content scoping narrows the FTS rows before the hit cap is applied. */
    @Test
    fun readerContentScopeNarrowsPerekAndPasukRows() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, "אלהים ברא את השמים")
        fixture.addVerse(2, 1, 2, "אלהים יראה")
        fixture.writeTanah()
        val engine = fixture.engine()

        val chapterHits = engine.search(
            query = SearchIndexTestText.GOD_WORD,
            searchPasuk = true,
            searchPerush = false,
            selection = SearchIndexSelection(setOf(1), 10, contentScope = SearchContentScope(perekId = 1)),
        )
        val pasukHits = engine.search(
            query = SearchIndexTestText.GOD_WORD,
            searchPasuk = true,
            searchPerush = false,
            selection = SearchIndexSelection(
                setOf(1), 10,
                contentScope = SearchContentScope(perekId = 1, pasukNumber = 2),
            ),
        )

        assertEquals(
            listOf(1 to 1, 1 to 2),
            chapterHits.map { it.perekId to it.pasukNumber }
                .sortedWith(compareBy({ it.first }, { it.second })),
        )
        assertEquals(listOf(1 to 2), pasukHits.map { it.perekId to it.pasukNumber })
        engine.close()
    }

    /** Generation ordering ranks commentator era first, then canonical source order. */
    @Test
    fun generationOrderingRanksEraThenSourceOrder() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.UNUSED)
        fixture.writeTanah()
        fixture.writeNotes()
        SearchIndexFixtures.createDeliveredIndex(
            File(fixture.directory, SearchIndexTestText.DELIVERED_FILE),
            fingerprints = FixtureFingerprints(versesFingerprint(), notesFingerprint()),
            slimNotes = false,
            notesDocs = listOf(
                FixtureIndexDoc(1, "באר מאוחר", "באר", FixtureDocLocation(5, 1, 8, 1)),
                FixtureIndexDoc(2, "באר מוקדם", "באר", FixtureDocLocation(9, 1, 7, 1)),
            ),
        )
        fixture.sources.stagedPath = File(fixture.directory, SearchIndexTestText.DELIVERED_FILE).absolutePath
        val engine = fixture.engine()
        // Perush 7 is the earlier generation (priority 1), perush 8 the later (priority 2).
        val ordering = SearchOrdering(SearchSort.GENERATION, mapOf(7 to 1, 8 to 2))
        val hits = engine.searchNotes("באר", ordering = ordering)
        assertEquals(2, hits.size)
        assertEquals(7, hits[0].perushId)
        assertEquals(8, hits[1].perushId)
        assertEquals(listOf(8, 7), engine.searchNotes("באר").map { it.perushId })
        engine.close()
    }

    /** A byte-corrupted index file is deleted and rebuilt — the search recovers instead of erroring. */
    @Test
    fun byteCorruptedIndexFileIsRebuiltAndSearchRecovers() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.FIRST_VERSE)
        fixture.writeTanah()
        val engine = fixture.engine()
        assertEquals(1, engine.searchVerses(SearchIndexTestText.OPENING_WORD).size)
        engine.close()

        // Smash the SQLite header page and seed stale journaling sidecars.
        java.io.RandomAccessFile(fixture.indexPath, "rw").use { file ->
            file.seek(0)
            file.write(ByteArray(100) { 0x7f })
        }
        File(fixture.indexPath + "-wal").writeBytes(byteArrayOf(1))
        File(fixture.indexPath + "-shm").writeBytes(byteArrayOf(1))

        val recovered = engine.searchVerses(SearchIndexTestText.OPENING_WORD)
        assertEquals(1, recovered.size)
        assertEquals(1, recovered[0].perekId)
        // The rebuilt cache is valid — a repeat search neither errors nor re-corrupts.
        assertEquals(1, engine.searchVerses(SearchIndexTestText.OPENING_WORD).size)
        engine.close()
    }

    /** A non-database index file rebuilds instead of poisoning every search. */
    @Test
    fun nonDatabaseIndexFileIsRebuiltInsteadOfPoisoningSearch() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.FIRST_VERSE)
        fixture.writeTanah()
        File(fixture.indexPath).writeBytes("not sqlite".toByteArray(Charsets.UTF_8))
        val engine = fixture.engine()
        val hits = engine.searchVerses(SearchIndexTestText.OPENING_WORD)
        assertEquals(1, hits.size)
        assertEquals(1, engine.searchVerses(SearchIndexTestText.OPENING_WORD).size)
        engine.close()
    }

    /** The legacy external-content layout sweeps the whole derived cache file. */
    @Test
    fun legacyContentTablesSweepTheIndexFile() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.FIRST_VERSE)
        fixture.writeTanah()
        // Seed a legacy-shaped index file.
        val legacy = JdbcSearchIndexConnection.Factory.open(fixture.indexPath)
        legacy.execute("CREATE TABLE verses_content (id INTEGER)")
        legacy.close()
        val engine = fixture.engine()
        val hits = engine.searchVerses(SearchIndexTestText.OPENING_WORD, books = setOf(1))
        assertEquals(1, hits.size)
        val probe = JdbcSearchIndexConnection.Factory.open(fixture.indexPath)
        assertFalse(SearchIndexSchema.hasLegacyContentTables(probe))
        probe.close()
        engine.close()
    }
}
