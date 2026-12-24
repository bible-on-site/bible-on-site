package com.tanah.daily929.dev.calendar

import java.time.Instant
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** The tzeit-aware learning date's rollover boundary. */
class LearningDateResolverTest {

    /** The computed boundary is exactly where the learning date changes. */
    @Test
    fun `the computed boundary is exactly where the learning date changes`() {
        val start = Instant.parse("2025-12-24T00:00:00Z").toEpochMilli()
        val boundary = LearningDateResolver.nextLearningDateChangeUtcMillis(start, fixedOffset)

        assertTrue(boundary > start)
        val before = LearningDateResolver.learningHebrewDate(boundary - 1, fixedOffset)
        val at = LearningDateResolver.learningHebrewDate(boundary, fixedOffset)
        val later = LearningDateResolver.learningHebrewDate(boundary + 60_000L, fixedOffset)
        assertTrue("the boundary must advance the learning date", before != at)
        assertEquals(at, later)
    }

    /** After today's dusk the next boundary is tomorrow's dusk, not an immediate repeat. */
    @Test
    fun `after dusk the next boundary is tomorrow's dusk`() {
        val start = Instant.parse("2025-12-24T00:00:00Z").toEpochMilli()
        val todayBoundary = LearningDateResolver.nextLearningDateChangeUtcMillis(start, fixedOffset)
        val tomorrowBoundary = LearningDateResolver.nextLearningDateChangeUtcMillis(todayBoundary, fixedOffset)

        val spacing = tomorrowBoundary - todayBoundary
        assertTrue("boundary spacing was $spacing ms", spacing in TWENTY_HOURS..TWENTY_EIGHT_HOURS)
    }

    private companion object {
        private const val TWO_HOURS_MILLIS = 2 * 60 * 60 * 1000L
        private const val TWENTY_HOURS = 20 * 60 * 60 * 1000L
        private const val TWENTY_EIGHT_HOURS = 28 * 60 * 60 * 1000L
        private val fixedOffset = LearningDateResolver.TimezoneOffsetSource { TWO_HOURS_MILLIS }
    }
}
