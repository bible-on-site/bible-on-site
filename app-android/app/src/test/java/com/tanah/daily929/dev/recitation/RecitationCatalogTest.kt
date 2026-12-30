package com.tanah.daily929.dev.recitation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/** Catalog contract and timeline mapping. */
class RecitationCatalogTest {
    /** Parses a valid catalog and matches only the recorded text. */
    @Test
    fun parsesAValidCatalogAndMatchesOnlyTheRecordedText() {
        val track = RecitationCatalog.parse(RecitationFixtures.catalogText()).content.tracks.single()

        assertTrue(track.matches(RecitationFixtures.pasukim))
        assertFalse(track.matches(listOf(RecitationFixtures.pasuk(1, "אב"), RecitationFixtures.pasuk(2, "גה"))))
    }

    /** Rejects words on an unapproved track. */
    @Test
    fun rejectsWordsOnAnUnapprovedTrack() {
        val unapproved = RecitationFixtures.track().copy(alignmentStatus = "needs_review")

        assertThrows(IllegalArgumentException::class.java) { unapproved.validate() }
    }

    /** Rejects overlapping intervals. */
    @Test
    fun rejectsOverlappingIntervals() {
        val words = RecitationFixtures.track().words
        val overlapping = RecitationFixtures.track().copy(words = listOf(words[0], words[1].copy(startMs = 500.0)))

        assertThrows(IllegalArgumentException::class.java) { overlapping.validate() }
    }

    /** Approves only word bounded ranges. */
    @Test
    fun approvesOnlyWordBoundedRanges() {
        val track = RecitationFixtures.track()

        assertTrue(track.approves(RecitationRange(100.0, 3000.0)))
        assertFalse(track.approves(RecitationRange(150.0, 900.0)))
        assertEquals(listOf(RecitationRange(100.0, 900.0), RecitationRange(2000.0, 3000.0)), track.pasukRanges())
    }

    /** Timeline maps clip positions across the pause. */
    @Test
    fun timelineMapsClipPositionsAcrossThePause() {
        val track = RecitationFixtures.track()
        val timeline = RecitationTimeline(track, track.pasukRanges(), pauseMs = 500.0)

        assertEquals("אב", timeline.wordAt(0.0)?.text)
        assertEquals(null, timeline.wordAt(1000.0))
        assertEquals("גד", timeline.wordAt(1300.0)?.text)
        assertEquals(1500.0, timeline.positionOf(2200.0))
        assertEquals(null, timeline.positionOf(1500.0))
    }

    /** A bookmark seeks only continuous playback and survives stops. */
    @Test
    fun aBookmarkSeeksOnlyContinuousPlaybackAndSurvivesStops() {
        val timeline = RecitationTimeline(RecitationFixtures.track())
        val cursor = RecitationCursor()
        cursor.begin("word:1:2:1", continuous = false)
        cursor.markResume(1, 2000.0)
        assertFalse(cursor.barIssued)
        cursor.end()

        assertEquals(null, cursor.pendingSeek(1, continuous = false, timeline))
        assertEquals(2000.0, cursor.pendingSeek(1, continuous = true, timeline))
        cursor.begin("chapter:1", continuous = true)
        cursor.end()
        assertEquals(null, cursor.pendingSeek(1, continuous = true, timeline))
    }
}
