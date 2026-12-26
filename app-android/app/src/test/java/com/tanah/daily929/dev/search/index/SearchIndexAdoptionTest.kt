package com.tanah.daily929.dev.search.index

import com.tanah.daily929.dev.reader.perushim.PerushNoteBlobCodec
import com.tanah.daily929.dev.reader.perushim.PerushNoteRecord
import com.tanah.daily929.dev.search.SearchContentScope
import com.tanah.daily929.dev.search.SearchOrdering
import com.tanah.daily929.dev.search.SearchSort
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * JDBC integration coverage of the delivered-index adoption contract — the
 * whole-file swap, verses-only mining of a mismatched generation, slim body
 * resolution, rejection marking and generation ordering, all against the
 * exact SQLite artifacts the device ships.
 */
internal class SearchIndexAdoptionTest {
    /** Whole-file adoption: a matching staged index replaces the working file by rename. */
    @Test
    fun matchingDeliveredIndexAdoptsWholeFile() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, "x")
        fixture.writeTanah()
        fixture.writeNotes()
        val versesFp = versesFingerprint()
        val notesFp = notesFingerprint()
        SearchIndexFixtures.createDeliveredIndex(
            File(fixture.directory, SearchIndexTestText.DELIVERED_FILE),
            versesFingerprint = versesFp,
            notesFingerprint = notesFp,
            slimNotes = true,
            notesDocs = listOf(FixtureIndexDoc(1, SearchIndexTestText.UNUSED, "פירוש", 1, 1, 7, 1, noteIdx = 0)),
        )
        fixture.sources.stagedPath = File(fixture.directory, SearchIndexTestText.DELIVERED_FILE).absolutePath
        val engine = fixture.engine()
        assertTrue(engine.checkCommentaryIndex { false })
        // The adoption moved the staged file onto the working index path.
        assertFalse(File(fixture.directory, SearchIndexTestText.DELIVERED_FILE).exists())
        assertTrue(File(fixture.indexPath).isFile)
        val probe = JdbcSearchIndexConnection.Factory.open(fixture.indexPath)
        val stored = SearchIndexSchema.storedFingerprint(probe, SearchIndexSchema.TABLE_NOTES)
        probe.close()
        assertEquals(notesFp, stored)
        engine.close()
    }

    /** A notes-mismatched staged file still supplies its verses table. */
    @Test
    fun mismatchedNotesStagedFileStillAdoptsVerses() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.UNUSED)
        fixture.writeTanah()
        // The pack is present but its generation mismatches the staged file's
        // notes half — settled, so the spent file deletes after verses adoption.
        fixture.writeNotes()
        val versesFp = versesFingerprint()
        SearchIndexFixtures.createDeliveredIndex(
            File(fixture.directory, SearchIndexTestText.DELIVERED_FILE),
            versesFingerprint = versesFp,
            notesFingerprint = "v4:other-generation:n2",
            slimNotes = true,
            versesDocs = listOf(FixtureIndexDoc(1, "שלום עולם", "שלום עולם", 1, 1, 0, 1)),
        )
        fixture.sources.stagedPath = File(fixture.directory, SearchIndexTestText.DELIVERED_FILE).absolutePath
        val engine = fixture.engine()
        val hits = engine.searchVerses("שלום")
        assertEquals(1, hits.size)
        // The staged file is spent after settling — never left behind.
        assertFalse(File(fixture.directory, SearchIndexTestText.DELIVERED_FILE).exists())
        engine.close()
    }

    /** Slim notes hits resolve bodies from the compressed blob by exact identity. */
    @Test
    fun slimNotesHitsResolveBodiesFromBlobs() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.UNUSED)
        fixture.writeTanah()
        fixture.writeNotes()
        val versesFp = versesFingerprint()
        val notesFp = notesFingerprint()
        SearchIndexFixtures.createDeliveredIndex(
            File(fixture.directory, SearchIndexTestText.DELIVERED_FILE),
            versesFingerprint = versesFp,
            notesFingerprint = notesFp,
            slimNotes = true,
            notesDocs = listOf(FixtureIndexDoc(1, "", "באר", 1, 1, 7, 1, noteIdx = 0)),
        )
        fixture.sources.stagedPath = File(fixture.directory, SearchIndexTestText.DELIVERED_FILE).absolutePath
        fixture.sources.blobs = mapOf(1 to fixtureNoteBlob("באר היטב את העניין"))
        val engine = fixture.engine()
        val hits = engine.searchNotes("באר")
        assertEquals(1, hits.size)
        assertTrue(hits[0].isCommentary)
        assertTrue(hits[0].body.contains("היטב"))
        assertEquals(7, hits[0].perushId)
        engine.close()
    }

    /** Reader content scoping narrows slim note rows before body resolution and the hit cap. */
    @Test
    fun readerContentScopeNarrowsSlimNotes() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.UNUSED)
        fixture.writeTanah()
        fixture.writeNotes()
        val versesFp = versesFingerprint()
        val notesFp = notesFingerprint()
        SearchIndexFixtures.createDeliveredIndex(
            File(fixture.directory, SearchIndexTestText.DELIVERED_FILE),
            versesFingerprint = versesFp,
            notesFingerprint = notesFp,
            slimNotes = true,
            notesDocs = listOf(
                FixtureIndexDoc(1, "", "באר", 1, 1, 7, 1, noteIdx = 0),
                FixtureIndexDoc(2, "", "באר", 1, 2, 7, 1, noteIdx = 1),
                FixtureIndexDoc(3, "", "באר", 2, 1, 7, 1, noteIdx = 0),
            ),
        )
        fixture.sources.stagedPath = File(fixture.directory, SearchIndexTestText.DELIVERED_FILE).absolutePath
        fixture.sources.blobs = mapOf(
            1 to PerushNoteBlobCodec.encode(
                listOf(
                    PerushNoteRecord(perushId = 7, pasuk = 1, noteIdx = 0, content = "באר בפסוק א"),
                    PerushNoteRecord(perushId = 7, pasuk = 2, noteIdx = 1, content = "באר בפסוק ב"),
                ),
            ),
            2 to fixtureNoteBlob("באר בפרק אחר"),
        )
        val engine = fixture.engine()

        val chapterHits = engine.search(
            query = "באר",
            searchPasuk = false,
            searchPerush = true,
            books = setOf(1),
            limit = 10,
            contentScope = SearchContentScope(perekId = 1),
        )
        val pasukHits = engine.search(
            query = "באר",
            searchPasuk = false,
            searchPerush = true,
            books = setOf(1),
            limit = 10,
            contentScope = SearchContentScope(perekId = 1, pasukNumber = 2),
        )

        assertEquals(
            listOf(1 to 1, 1 to 2),
            chapterHits.map { it.perekId to it.pasukNumber }
                .sortedWith(compareBy({ it.first }, { it.second })),
        )
        assertEquals(listOf(1 to 2), pasukHits.map { it.perekId to it.pasukNumber })
        assertEquals("באר בפסוק ב", pasukHits.single().body)
        assertEquals(1, pasukHits.single().noteIdx)
        engine.close()
    }

    /** An indexed identity missing from the blob never surfaces a blank hit. */
    @Test
    fun slimHitMissingFromBlobIsDropped() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.UNUSED)
        fixture.writeTanah()
        fixture.writeNotes()
        val versesFp = versesFingerprint()
        val notesFp = notesFingerprint()
        SearchIndexFixtures.createDeliveredIndex(
            File(fixture.directory, SearchIndexTestText.DELIVERED_FILE),
            versesFingerprint = versesFp,
            notesFingerprint = notesFp,
            slimNotes = true,
            notesDocs = listOf(FixtureIndexDoc(1, "", "באר", 1, 1, 7, 1, noteIdx = 3)),
        )
        fixture.sources.stagedPath = File(fixture.directory, SearchIndexTestText.DELIVERED_FILE).absolutePath
        fixture.sources.blobs = mapOf(1 to fixtureNoteBlob("באר היטב", noteIdx = 0))
        val engine = fixture.engine()
        val hits = engine.searchNotes("באר")
        assertTrue(hits.isEmpty())
        engine.close()
    }

    /** The fat-layout working index is never replaced by a same-fat staged copy — rejection marker pins it. */
    @Test
    fun fatStagedIndexWithCurrentWorkingIndexIsRejected() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.UNUSED)
        fixture.writeTanah()
        fixture.writeNotes()
        val versesFp = versesFingerprint()
        val notesFp = notesFingerprint()
        // Seed the working index as a fat-layout file already carrying the notes fingerprint.
        SearchIndexFixtures.createDeliveredIndex(
            File(fixture.indexPath),
            versesFingerprint = versesFp,
            notesFingerprint = notesFp,
            slimNotes = false,
            notesDocs = listOf(FixtureIndexDoc(1, "באר היטב", "באר", 1, 1, 7, 1, noteIdx = 0)),
        )
        SearchIndexFixtures.createDeliveredIndex(
            File(fixture.directory, SearchIndexTestText.DELIVERED_FILE),
            versesFingerprint = versesFp,
            notesFingerprint = notesFp,
            slimNotes = false,
        )
        fixture.sources.stagedPath = File(fixture.directory, SearchIndexTestText.DELIVERED_FILE).absolutePath
        fixture.sources.deliveredSize = File(fixture.directory, SearchIndexTestText.DELIVERED_FILE).length()
        val engine = fixture.engine()
        assertTrue(engine.checkCommentaryIndex { false })
        // The fat staged copy survived (left for verses mining then deletion) and the marker was written.
        assertTrue(File(fixture.indexPath + ".delivered-fat").isFile)
        engine.close()
    }

    /** Generation ordering ranks commentator era first, then canonical source order. */
    @Test
    fun generationOrderingRanksEraThenSourceOrder() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.UNUSED)
        fixture.writeTanah()
        fixture.writeNotes()
        val versesFp = versesFingerprint()
        val notesFp = notesFingerprint()
        SearchIndexFixtures.createDeliveredIndex(
            File(fixture.directory, SearchIndexTestText.DELIVERED_FILE),
            versesFingerprint = versesFp,
            notesFingerprint = notesFp,
            slimNotes = false,
            notesDocs = listOf(
                FixtureIndexDoc(1, "באר מאוחר", "באר", 5, 1, 8, 1),
                FixtureIndexDoc(2, "באר מוקדם", "באר", 9, 1, 7, 1),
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
        engine.close()
    }
}
