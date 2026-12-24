package com.tanah.daily929.dev.catalog

import com.tanah.daily929.dev.calendar.HebrewCalendar
import com.tanah.daily929.dev.content.SqliteAccessException
import com.tanah.daily929.dev.content.SqliteDatabase

/**
 * Loads the 929 schedule rows from an opened bundled tanah database. Rows with
 * malformed or nonexistent Hebrew dates are skipped exactly like the reference
 * load — seed/test values can never break resolution — and a database without
 * the table at all degrades to an empty schedule.
 */
object PerekScheduleLoader {
    private const val SCHEDULE_QUERY = "SELECT perek_id, cycle, date FROM tanah_perek_date"
    private const val DATE_LENGTH = 8
    private const val FIRST_PEREK_ID = 1

    /**
     * Loads every schedule row and builds the immutable resolution structure.
     * A missing table surfaces as an empty schedule: the reference catches the
     * SQLite error the same way, so old/test databases keep resolving through
     * the program fallback.
     */
    @Throws(SqliteAccessException::class)
    fun load(database: SqliteDatabase): PerekSchedule {
        val rows = try {
            database.query(SCHEDULE_QUERY) { row ->
                Triple(
                    (row.long("perek_id") ?: 0L).toInt(),
                    (row.long("cycle") ?: 0L).toInt(),
                    row.string("date"),
                )
            }
        } catch (expected: SqliteAccessException) {
            // A missing table in an old or seed database is expected control
            // flow: the reference catches the same SQLite error and resolves
            // through the program fallback with an empty schedule.
            return emptySchedule()
        }
        return build(rows)
    }

    /** Builds the schedule from raw rows — exposed for host tests driving fixtures directly. */
    fun build(rows: List<Triple<Int, Int, String?>>): PerekSchedule {
        val entriesByDate = mutableMapOf<Int, PerekSchedule.ScheduleAssignment>()
        val byCycle = mutableMapOf<Int, MutableList<PerekSchedule.ScheduleAssignment>>()
        val parsed = rows.mapNotNull { (perekId, cycle, dateText) ->
            parseRow(perekId, cycle, dateText)
        }
        for ((dateNumber, assignment) in parsed) {
            entriesByDate[dateNumber] = assignment
            byCycle.getOrPut(assignment.cycle) { mutableListOf() }.add(assignment)
        }
        val timelines = byCycle.mapValues { (_, assignments) ->
            val ordered = assignments.sortedBy { it.unixDays }
            val startDay = ordered.firstOrNull { it.perekId == FIRST_PEREK_ID }?.unixDays
                ?: ordered.first().unixDays
            PerekSchedule.CycleTimeline(
                startUnixDays = startDay,
                days = ordered.map { it.unixDays }.toLongArray(),
                perekIds = ordered.map { it.perekId }.toIntArray(),
            )
        }
        val spans = timelines.entries.sortedBy { it.key }.map { (cycle, timeline) ->
            PerekSchedule.ConfirmedSpan(
                cycle = cycle,
                startUnixDays = timeline.startUnixDays,
                endUnixDays = timeline.startUnixDays + PerekSchedule.CYCLE_DAYS - 1,
            )
        }
        return PerekSchedule(entriesByDate, timelines, spans)
    }

    /** Parses one raw row into its date number and assignment, or null when the row is malformed. */
    private fun parseRow(perekId: Int, cycle: Int, dateText: String?): Pair<Int, PerekSchedule.ScheduleAssignment>? {
        val dateNumber = dateText
            ?.takeIf { it.length == DATE_LENGTH }
            ?.toIntOrNull()
        val unixDays = dateNumber?.let {
            val date = HebrewCalendar.HebrewDate.fromDateNumber(it)
            HebrewCalendar.hebrewToUnixDays(date.year, date.month, date.day)
        }
        return if (dateNumber != null && unixDays != null) {
            dateNumber to PerekSchedule.ScheduleAssignment(perekId, cycle, unixDays)
        } else {
            null
        }
    }

    private fun emptySchedule(): PerekSchedule = PerekSchedule(emptyMap(), emptyMap(), emptyList())
}
