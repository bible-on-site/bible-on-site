package com.tanah.daily929.dev.recitation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The replacement player restores source time and does not play if the original was paused. */
class RecitationEngineRecreationTest : RecitationEngineHarness() {
    /** A replacement seeks to the exact source offset, even between timed words. */
    @Test
    fun resumesPlayingChapterFromSourcePosition() {
        started()
        player.positionMs = 1500.0
        val snapshot = checkNotNull(engine.resumePoint)
        assertEquals(RecitationResumePoint("chapter:1", 1500.0, true), snapshot)

        restore(snapshot)

        assertEquals(1500.0, player.seeked)
        assertEquals(RecitationState.PLAYING, engine.state)
    }

    /** Recreated clips may have different positions when the pause preference changes. */
    @Test
    fun restoresPausedSelectionWithoutClaimingFocus() {
        settings.recitationVersePauseMs = 500
        started()
        val track = RecitationFixtures.track()
        engine.play(RecitationRequest("verses:1:1,2", 1, RecitationFixtures.pasukim, track.pasukRanges()))
        lane.drain()
        player.onReady()
        player.positionMs = 1550.0
        engine.toggle()
        val snapshot = checkNotNull(engine.resumePoint)
        assertEquals(RecitationResumePoint("verses:1:1,2", 2250.0, false), snapshot)
        settings.recitationVersePauseMs = 250
        focus.granted = false

        restore(snapshot)

        assertEquals(1300.0, player.seeked)
        assertEquals(RecitationState.PAUSED, engine.state)
        assertFalse(player.playing)
        assertTrue(listener.failures.isEmpty())
        focus.granted = true
        engine.toggle()
        assertTrue(player.playing)
    }

    /** Saving before a replacement finishes loading still retains its requested position and pause state. */
    @Test
    fun keepsPendingRestoreAndDropsItOnReset() {
        started()
        val point = RecitationResumePoint("word:1:2:1", 2500.0, false)
        engine.reset()
        engine.play(checkNotNull(point.requestFor(RecitationFixtures.track(), RecitationFixtures.pasukim)))
        assertEquals(point, engine.resumePoint)
        engine.reset()
        lane.drain()
        assertNull(engine.resumePoint)
        assertEquals(RecitationState.IDLE, engine.state)
    }

    /** Bookmark-only restore stays idle; stale active requests commit no part of the snapshot. */
    @Test
    fun restoresBookmarkOnlyWhenTheSnapshotIsValid() {
        started()
        engine.reset()
        val track = RecitationFixtures.track()
        val text = RecitationFixtures.pasukim
        val bookmark = RecitationSessionSnapshot(1, false, 2000.0, null, track.playbackSha256)
        val stale = bookmark.copy(playback = RecitationResumePoint("pasuk:1:9", 2300.0, true))

        assertFalse(stale.applyAudio(library, engine, text))
        assertNull(engine.cursor.bookmark)
        assertTrue(bookmark.applyAudio(library, engine, text))
        assertEquals(RecitationState.IDLE, engine.state)
        chapter()
        player.onReady()
        assertEquals(2000.0, player.seeked)
    }

    private fun restore(point: RecitationResumePoint) {
        engine.release()
        setUp()
        engine.play(checkNotNull(point.requestFor(RecitationFixtures.track(), RecitationFixtures.pasukim)))
        lane.drain()
        player.onReady()
    }
}
