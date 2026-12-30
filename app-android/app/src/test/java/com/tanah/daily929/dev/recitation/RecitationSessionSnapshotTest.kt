package com.tanah.daily929.dev.recitation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Saved playback is accepted only for the reader and verified recording it came from. */
class RecitationSessionSnapshotTest {
    private val track = RecitationFixtures.track()
    private val text = RecitationFixtures.pasukim
    private val snapshot = RecitationSessionSnapshot(
        1, true, 100.0, RecitationResumePoint("verses:1:1,2", 2300.0, true), track.playbackSha256,
    )

    /** Round-trips all fields, including snapshots with no active playback. */
    @Test
    fun roundTripsPlaybackBookmarkAndChapterSelection() {
        val paused = snapshot.forRecreation(false)
        assertEquals(snapshot, snapshot.forRecreation(true))
        assertFalse(checkNotNull(paused.playback).playing)
        for (saved in listOf(
            snapshot,
            paused,
            paused.copy(playback = null),
            paused.copy(bookmarkMs = null, playback = null, recordingSha = null),
        )) {
            assertEquals(saved, RecitationSessionSnapshot.decode(saved.encode()))
        }
    }

    /** Rejects missing, unsupported and impossible states atomically. */
    @Test
    fun rejectsInvalidSnapshots() {
        val active = checkNotNull(snapshot.playback)
        val invalid = listOf(
            snapshot.copy(perekId = 930),
            snapshot.copy(bookmarkMs = -1.0),
            snapshot.copy(recordingSha = "broken"),
            snapshot.copy(playback = active.copy(key = "chapter:2")),
            snapshot.copy(playback = active.copy(key = "verses:1:2,1")),
            snapshot.copy(playback = active.copy(key = "word:1:1:0")),
            RecitationSessionSnapshot(1, false, null, null, null),
        )
        for (payload in invalid.map { it.encode() } + listOf(null, "", "recitation2;{}", "recitation1;{")) {
            assertNull(payload, RecitationSessionSnapshot.decode(payload))
        }
    }

    /** Changed or removed recordings must not restore an old bookmark or request. */
    @Test
    fun rejectsStaleRecordingMetadata() {
        assertTrue(snapshot.matchesRecording(track, text, installed = true))
        assertFalse(snapshot.matchesRecording(track, text, installed = false))
        assertFalse(snapshot.matchesRecording(track, emptyList(), installed = true))
        assertFalse(snapshot.copy(bookmarkMs = 5000.0).matchesRecording(track, text, installed = true))
        assertFalse(snapshot.copy(recordingSha = track.textSha256).matchesRecording(track, text, installed = true))
    }

    /** Reconstructs each request from catalog intervals, not from saved clip offsets. */
    @Test
    fun rebuildsRequestsFromCurrentApprovedIntervals() {
        val chapter = RecitationResumePoint("chapter:1", 0.0, true).requestFor(track, text)
        assertEquals("chapter:1", chapter?.key)
        assertNull(chapter?.ranges)
        assertEquals(track.pasukRanges(), snapshot.playback?.requestFor(track, text)?.ranges)
        for (key in listOf("pasuk:1:2", "word:1:2:1")) {
            val point = RecitationResumePoint(key, 2300.0, false)
            assertEquals(listOf(track.pasukRange(2)), point.requestFor(track, text)?.ranges)
            assertNull(point.copy(sourceMs = 1000.0).requestFor(track, text))
            assertNull(point.requestFor(RecitationFixtures.track("pending"), text))
        }
        assertNull(RecitationResumePoint("pasuk:1:9", 2300.0, false).requestFor(track, text))
    }

    /** Synthetic clip silence resumes at the next interval even at a shared source boundary. */
    @Test
    fun mapsSyntheticSilenceToTheNextAudibleInterval() {
        val ranges = listOf(RecitationRange(100.0, 900.0), RecitationRange(900.0, 3000.0))
        val before = RecitationTimeline(track, ranges, pauseMs = 500.0)
        val after = RecitationTimeline(track, ranges, pauseMs = 250.0)
        assertEquals(900.0, before.sourcePosition(1000.0))
        assertEquals(1050.0, after.restoredPosition(900.0))
    }
}
