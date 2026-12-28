package com.tanah.daily929.dev.search.index

import com.tanah.daily929.dev.reader.perushim.PerushNoteBlobCodec
import com.tanah.daily929.dev.reader.perushim.PerushNoteRecord
import com.tanah.daily929.dev.search.SearchContentScope
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Slim (NoteIdx) delivered-index behavior: blob body resolution, ordinals, batching, scope and missing rows. */
internal class SearchIndexSlimNotesTest {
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
            fingerprints = FixtureFingerprints(versesFp, notesFp),
            slimNotes = true,
            notesDocs = listOf(FixtureIndexDoc(1, "", "באר", FixtureDocLocation(1, 1, 7, 1, 0))),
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
            fingerprints = FixtureFingerprints(versesFingerprint(), notesFingerprint()),
            slimNotes = true,
            notesDocs = listOf(
                FixtureIndexDoc(1, "", FIRST_SIGN, FixtureDocLocation(1, 1, 7, 1, 0)),
                FixtureIndexDoc(2, "", SECOND_SIGN, FixtureDocLocation(1, 1, 7, 1, 1)),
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
            fingerprints = FixtureFingerprints(versesFingerprint(), notesFingerprint()),
            slimNotes = true,
            notesDocs = listOf(
                FixtureIndexDoc(1, "", FIRST_SIGN, FixtureDocLocation(1, 1, 7, 1, 0)),
                FixtureIndexDoc(2, "", SECOND_SIGN, FixtureDocLocation(2, 1, 7, 1, 0)),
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
            fingerprints = FixtureFingerprints(versesFp, notesFp),
            slimNotes = true,
            notesDocs = listOf(
                FixtureIndexDoc(1, "", "באר", FixtureDocLocation(1, 1, 7, 1, 0)),
                FixtureIndexDoc(2, "", "באר", FixtureDocLocation(1, 2, 7, 1, 1)),
                FixtureIndexDoc(3, "", "באר", FixtureDocLocation(2, 1, 7, 1, 0)),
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
            selection = SearchIndexSelection(setOf(1), 10, contentScope = SearchContentScope(perekId = 1)),
        )
        val pasukHits = engine.search(
            query = "באר",
            searchPasuk = false,
            searchPerush = true,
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
            fingerprints = FixtureFingerprints(versesFp, notesFp),
            slimNotes = true,
            notesDocs = listOf(
                FixtureIndexDoc(1, "", FOUND_NOTE_TEXT, FixtureDocLocation(1, 1, 7, 1, 0)),
                FixtureIndexDoc(2, "", "באר חסר", FixtureDocLocation(1, 1, 7, 1, 99)),
            ),
        )
        fixture.sources.stagedPath = File(fixture.directory, SearchIndexTestText.DELIVERED_FILE).absolutePath
        fixture.sources.blobs = mapOf(1 to fixtureNoteBlob(FOUND_NOTE_TEXT, noteIdx = 0))
        val engine = fixture.engine()

        val hits = engine.searchNotes("באר")

        assertEquals(listOf(FOUND_NOTE_TEXT), hits.map { it.body })
        engine.close()
    }

    private companion object {
        private const val SIGN_QUERY = "סימן"
        private const val FIRST_SIGN = "סימן ראשון"
        private const val SECOND_SIGN = "סימן שני"
        private const val FOUND_NOTE_TEXT = "באר נמצא"
        private const val BLOB_NOTE_TEXT = "סימן מהבלוב"
    }
}
