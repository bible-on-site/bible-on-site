package com.tanah.daily929.dev.catalog

import com.tanah.daily929.dev.content.BundledContentDatabaseContracts
import com.tanah.daily929.dev.content.JdbcSqliteDatabase
import com.tanah.daily929.dev.content.repositoryFile
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

private const val FIRST_STUDY_DATE = "57750329"

/** Schedule resolution coverage — fixture edge cases plus golden validation on the production snapshot. */
class PerekScheduleTest {

    /** Golden snapshot schedules resolve exact and review days. */
    @Test
    fun `golden snapshot schedules resolve exact and review days`() {
        val schedule = loadGoldenSchedule()

        // The first cycle starts 29 Kislev 5775 with perek 1.
        val first = schedule.resolveDay(57750329)
        assertEquals(LearningDayStatus.STUDY, first.status)
        assertEquals(1, first.perekId)
        assertEquals(1, first.cycle)

        // Scan the first two weeks by real days — numeric date increments do
        // not cross the Kislev/Tevet month boundary. Study days are
        // Sunday-Thursday, so the first Friday/Saturday are review days.
        val cycleStart = com.tanah.daily929.dev.calendar.HebrewCalendar.hebrewToUnixDays(5775, 3, 29)!!
        var reviewFound: LearningDay? = null
        var secondStudy: LearningDay? = null
        for (offset in 1..13) {
            val hebrew = com.tanah.daily929.dev.calendar.HebrewCalendar.unixDaysToHebrew(cycleStart + offset)
            val day = schedule.resolveDay(hebrew.toDateNumber())
            if (day.status == LearningDayStatus.STUDY && day.perekId == 2) {
                secondStudy = day
            }
            if (day.status == LearningDayStatus.REVIEW && reviewFound == null) {
                reviewFound = day
            }
        }
        assertTrue("perek 2 is scheduled early in the cycle", secondStudy != null)
        assertTrue("review days exist inside the first week", reviewFound != null)
        // The first review day of the program reviews perek 5 (Thursday's assignment).
        assertEquals(5, reviewFound?.perekId)
    }

    /** Golden snapshot resolution never exceeds the 929 inventory. */
    @Test
    fun `golden snapshot resolution never exceeds the 929 inventory`() {
        val schedule = loadGoldenSchedule()

        // Scan a full year starting at the confirmed cycle-4 start (7 Elul 5785).
        var resolved = 0
        var scanDays = 0
        var unixCursor = com.tanah.daily929.dev.calendar.HebrewCalendar.hebrewToUnixDays(5785, 12, 7)!!
        val end = unixCursor + 365
        while (unixCursor < end) {
            val hebrew = com.tanah.daily929.dev.calendar.HebrewCalendar.unixDaysToHebrew(unixCursor)
            val day = schedule.resolveDay(hebrew.toDateNumber())
            if (day.perekId != null) {
                resolved++
                assertTrue("perek ${day.perekId} within 1-929", day.perekId in 1..929)
            }
            unixCursor++
            scanDays++
        }
        assertTrue("most in-program days resolve a perek", resolved > scanDays / 2)
        assertEquals(365, scanDays)
    }

    /** Fixture schedule resolves study review and gap days. */
    @Test
    fun `fixture schedule resolves study review and gap days`() {
        // One small confirmed cycle: perek 1 Sunday, 2 Monday, 3 Tuesday.
        val rows = listOf(
            Triple(1, 1, FIRST_STUDY_DATE),
            Triple(2, 1, "57750330"),
            Triple(3, 1, "57750401"),
        )
        val schedule = PerekScheduleLoader.build(rows)

        assertEquals(LearningDayStatus.STUDY, schedule.resolveDay(57750329).status)
        val review = schedule.resolveDay(57750402)
        assertEquals(LearningDayStatus.REVIEW, review.status)
        assertEquals(3, review.perekId)

        // Before the program: no resolution.
        assertEquals(LearningDayStatus.NONE, schedule.resolveDay(57750328).status)
        assertNull(schedule.resolveDay(57750328).perekId)
    }

    /** Projected cycles follow the Sunday cadence beyond confirmed data. */
    @Test
    fun `projected cycles follow the Sunday cadence beyond confirmed data`() {
        // Confirmed cycle 1 starting 29 Kislev 5775 (a Sunday).
        val rows = listOf(Triple(1, 1, FIRST_STUDY_DATE))
        val schedule = PerekScheduleLoader.build(rows)

        // 1302 days later the projected cycle 2 begins; its first Sunday is a study day.
        val start = com.tanah.daily929.dev.calendar.HebrewCalendar.hebrewToUnixDays(5775, 3, 29)!!
        val projectedStart = start + PerekSchedule.CYCLE_SPAN_DAYS
        val hebrew = com.tanah.daily929.dev.calendar.HebrewCalendar.unixDaysToHebrew(projectedStart)
        val day = schedule.resolveDay(hebrew.toDateNumber())
        assertEquals(LearningDayStatus.STUDY, day.status)
        assertEquals(1, day.perekId)
        assertEquals(2, day.cycle)
        assertTrue(day.projected)

        // The Friday of the first projected week reviews perek 5 (week 0, day index 4).
        val friday = com.tanah.daily929.dev.calendar.HebrewCalendar.unixDaysToHebrew(projectedStart + 5)
        val fridayResolution = schedule.resolveDay(friday.toDateNumber())
        assertEquals(LearningDayStatus.REVIEW, fridayResolution.status)
        assertEquals(5, fridayResolution.perekId)

        // The gap day before the next projected cycle resolves nothing.
        val gap = com.tanah.daily929.dev.calendar.HebrewCalendar.unixDaysToHebrew(
            projectedStart + PerekSchedule.CYCLE_DAYS,
        )
        assertEquals(LearningDayStatus.NONE, schedule.resolveDay(gap.toDateNumber()).status)
    }

    /** Malformed rows are skipped like the reference load. */
    @Test
    fun `malformed rows are skipped like the reference load`() {
        val rows = listOf(
            Triple(1, 1, FIRST_STUDY_DATE),
            Triple(2, 1, "junk"),
            Triple(3, 1, null),
            Triple(4, 1, "57751301"), // Adar I in non-leap year 5775 — not a real date
        )
        val schedule = PerekScheduleLoader.build(rows)

        assertEquals(1, schedule.resolveDay(57750329).perekId)
        assertTrue(schedule.hasConfirmedCycles())
    }

    /** Unscheduled resolution falls back to the first perek. */
    @Test
    fun `unscheduled resolution falls back to the first perek`() {
        val schedule = PerekScheduleLoader.build(emptyList())

        assertEquals(1, schedule.todaysPerekId(57851207))
    }

    private fun loadGoldenSchedule(): PerekSchedule {
        val database = JdbcSqliteDatabase.Factory.openReadOnly(
            repositoryFile("app/BibleOnSite/Resources/Raw/${BundledContentDatabaseContracts.TANAH_VIEW_FILE_NAME}"),
        )
        database.use { opened ->
            return PerekScheduleLoader.load(opened)
        }
    }
}
