package com.tanah.daily929.dev.search.index

import com.tanah.daily929.dev.reader.perushim.PerushNoteBlobCodec
import com.tanah.daily929.dev.reader.perushim.PerushNoteRecord
import com.tanah.daily929.dev.search.SearchContentScope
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

    /** Distinct notes of the same pasuk and perush resolve by their ordinal NoteIdx, not by text reuse. */
    @Test
    fun slimNotesResolveDistinctOrdinalsForSamePasukAndPerush() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.UNUSED)
        fixture.writeTanah()
        fixture.writeNotes()
        SearchIndexFixtures.createDeliveredIndex(
            File(fixture.directory, SearchIndexTestText.DELIVERED_FILE),
            versesFingerprint = versesFingerprint(),
            notesFingerprint = notesFingerprint(),
            slimNotes = true,
            notesDocs = listOf(
                FixtureIndexDoc(1, "", FIRST_SIGN, 1, 1, 7, 1, noteIdx = 0),
                FixtureIndexDoc(2, "", SECOND_SIGN, 1, 1, 7, 1, noteIdx = 1),
            ),
        )
        fixture.sources.stagedPath = File(fixture.directory, SearchIndexTestText.DELIVERED_FILE).absolutePath
        fixture.sources.blobs = mapOf(
            1 to PerushNoteBlobCodec.encode(
                listOf(
                    PerushNoteRecord(perushId = 7, pasuk = 1, noteIdx = 0, content = FIRST_SIGN),
                    PerushNoteRecord(perushId = 7, pasuk = 1, noteIdx = 1, content = SECOND_SIGN),
                ),
            ),
        )
        val engine = fixture.engine()

        val hits = engine.searchNotes(SIGN_QUERY)

        assertEquals(setOf(FIRST_SIGN, SECOND_SIGN), hits.map { it.body }.toSet())
        assertEquals(setOf(0, 1), hits.map { it.noteIdx }.toSet())
        engine.close()
    }

    /** Slim hit bodies batch all perakim in one load and repeated searches reuse the exact-identity memo. */
    @Test
    fun slimHitBodiesBatchPerakimOnceAndReuseCachedBodies() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.UNUSED)
        fixture.writeTanah()
        fixture.writeNotes()
        SearchIndexFixtures.createDeliveredIndex(
            File(fixture.directory, SearchIndexTestText.DELIVERED_FILE),
            versesFingerprint = versesFingerprint(),
            notesFingerprint = notesFingerprint(),
            slimNotes = true,
            notesDocs = listOf(
                FixtureIndexDoc(1, "", FIRST_SIGN, 1, 1, 7, 1, noteIdx = 0),
                FixtureIndexDoc(2, "", SECOND_SIGN, 2, 1, 7, 1, noteIdx = 0),
            ),
        )
        fixture.sources.stagedPath = File(fixture.directory, SearchIndexTestText.DELIVERED_FILE).absolutePath
        fixture.sources.blobs = mapOf(
            1 to fixtureNoteBlob(FIRST_SIGN),
            2 to fixtureNoteBlob(SECOND_SIGN),
        )
        val engine = fixture.engine()

        val first = engine.searchNotes(SIGN_QUERY)
        val second = engine.searchNotes(SIGN_QUERY)

        assertEquals(setOf(FIRST_SIGN, SECOND_SIGN), first.map { it.body }.toSet())
        assertEquals(setOf(FIRST_SIGN, SECOND_SIGN), second.map { it.body }.toSet())
        assertEquals(listOf(setOf(1, 2)), fixture.sources.blobBatchRequests)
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

    /** An indexed identity missing from the blob drops only that corrupt hit. */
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
            notesDocs = listOf(
                FixtureIndexDoc(1, "", FOUND_NOTE_TEXT, 1, 1, 7, 1, noteIdx = 0),
                FixtureIndexDoc(2, "", "באר חסר", 1, 1, 7, 1, noteIdx = 99),
            ),
        )
        fixture.sources.stagedPath = File(fixture.directory, SearchIndexTestText.DELIVERED_FILE).absolutePath
        fixture.sources.blobs = mapOf(1 to fixtureNoteBlob(FOUND_NOTE_TEXT, noteIdx = 0))
        val engine = fixture.engine()

        val hits = engine.searchNotes("באר")

        assertEquals(listOf(FOUND_NOTE_TEXT), hits.map { it.body })
        engine.close()
    }

    /** A retained fat working index keeps serving its stored text and never reads slim blobs. */
    @Test
    fun fatWorkingIndexKeepsServingStoredText() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.UNUSED)
        fixture.writeTanah()
        fixture.writeNotes()
        SearchIndexFixtures.createDeliveredIndex(
            File(fixture.indexPath),
            versesFingerprint = versesFingerprint(),
            notesFingerprint = notesFingerprint(),
            slimNotes = false,
            notesDocs = listOf(FixtureIndexDoc(1, "סימן מהאינדקס", SIGN_QUERY, 1, 1, 7, 1)),
        )
        fixture.sources.blobs = mapOf(1 to fixtureNoteBlob("טקסט אחר מהבלוב"))
        val engine = fixture.engine()

        val hits = engine.searchNotes(SIGN_QUERY)

        assertEquals(listOf("סימן מהאינדקס"), hits.map { it.body })
        assertTrue(fixture.sources.blobBatchRequests.isEmpty())
        engine.close()
    }

    /** A matching slim delivery replaces a same-generation fat working index. */
    @Test
    fun fatWorkingIndexIsReplacedByMatchingSlimDelivery() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.UNUSED)
        fixture.writeTanah()
        fixture.writeNotes()
        SearchIndexFixtures.createDeliveredIndex(
            File(fixture.indexPath),
            versesFingerprint = versesFingerprint(),
            notesFingerprint = notesFingerprint(),
            slimNotes = false,
            notesDocs = listOf(FixtureIndexDoc(1, FAT_NOTE_TEXT, SIGN_QUERY, 1, 1, 7, 1)),
        )
        SearchIndexFixtures.createDeliveredIndex(
            File(fixture.directory, SearchIndexTestText.DELIVERED_FILE),
            versesFingerprint = versesFingerprint(),
            notesFingerprint = notesFingerprint(),
            slimNotes = true,
            notesDocs = listOf(FixtureIndexDoc(1, "", SIGN_QUERY, 1, 1, 7, 1, noteIdx = 0)),
        )
        fixture.sources.stagedPath = File(fixture.directory, SearchIndexTestText.DELIVERED_FILE).absolutePath
        fixture.sources.blobs = mapOf(1 to fixtureNoteBlob(BLOB_NOTE_TEXT))
        val engine = fixture.engine()

        val hits = engine.searchNotes(SIGN_QUERY)

        assertEquals(listOf(BLOB_NOTE_TEXT), hits.map { it.body })
        val probe = JdbcSearchIndexConnection.Factory.open(fixture.indexPath)
        assertFalse(SearchIndexSchema.notesDocumentsCarryText(probe))
        probe.close()
        engine.close()
    }

    /** Once a same-fat payload is rejected, later searches use the marker but a changed slim payload is evaluated. */
    @Test
    fun rejectedFatDeliveryIsNotRestoredAgainButChangedSlimIsEvaluated() = withSearchIndexFixture { fixture ->
        fixture.addVerse(1, 1, 1, SearchIndexTestText.UNUSED)
        fixture.writeTanah()
        fixture.writeNotes()
        SearchIndexFixtures.createDeliveredIndex(
            File(fixture.indexPath),
            versesFingerprint = versesFingerprint(),
            notesFingerprint = notesFingerprint(),
            slimNotes = false,
            notesDocs = listOf(FixtureIndexDoc(1, FAT_NOTE_TEXT, SIGN_QUERY, 1, 1, 7, 1)),
        )
        val packagedFat = File(fixture.directory, "packaged-fat.sqlite")
        SearchIndexFixtures.createDeliveredIndex(
            packagedFat,
            versesFingerprint = versesFingerprint(),
            notesFingerprint = notesFingerprint(),
            slimNotes = false,
            notesDocs = listOf(FixtureIndexDoc(1, FAT_NOTE_TEXT, SIGN_QUERY, 1, 1, 7, 1)),
        )
        fixture.sources.restoreSourcePath = packagedFat.absolutePath
        fixture.sources.deliveredSize = 4_242
        fixture.sources.blobs = mapOf(1 to fixtureNoteBlob(BLOB_NOTE_TEXT))
        val engine = fixture.engine()

        assertEquals(1, engine.searchNotes(SIGN_QUERY).size)
        assertEquals(1, engine.searchNotes(SIGN_QUERY).size)

        assertEquals(1, fixture.sources.restoreCount)
        assertTrue(File(SearchIndexAdoption.rejectedMarkerPath(fixture.indexPath)).isFile)
        engine.close()

        val packagedSlim = File(fixture.directory, "packaged-slim.sqlite")
        SearchIndexFixtures.createDeliveredIndex(
            packagedSlim,
            versesFingerprint = versesFingerprint(),
            notesFingerprint = notesFingerprint(),
            slimNotes = true,
            notesDocs = listOf(FixtureIndexDoc(1, "", SIGN_QUERY, 1, 1, 7, 1, noteIdx = 0)),
        )
        fixture.sources.restoreSourcePath = packagedSlim.absolutePath
        fixture.sources.deliveredSize = 2_424
        val upgraded = fixture.engine()

        assertEquals(listOf(BLOB_NOTE_TEXT), upgraded.searchNotes(SIGN_QUERY).map { it.body })

        assertEquals(2, fixture.sources.restoreCount)
        val probe = JdbcSearchIndexConnection.Factory.open(fixture.indexPath)
        assertFalse(SearchIndexSchema.notesDocumentsCarryText(probe))
        probe.close()
        assertFalse(File(SearchIndexAdoption.rejectedMarkerPath(fixture.indexPath)).exists())
        upgraded.close()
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
        assertTrue(File(SearchIndexAdoption.rejectedMarkerPath(fixture.indexPath)).isFile)
        engine.close()
    }

    private companion object {
        private const val SIGN_QUERY = "סימן"
        private const val FIRST_SIGN = "סימן ראשון"
        private const val SECOND_SIGN = "סימן שני"
        private const val FOUND_NOTE_TEXT = "באר נמצא"
        private const val BLOB_NOTE_TEXT = "סימן מהבלוב"
        private const val FAT_NOTE_TEXT = "סימן שמן"
    }
}
