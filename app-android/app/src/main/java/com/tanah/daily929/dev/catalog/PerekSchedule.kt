package com.tanah.daily929.dev.catalog

import com.tanah.daily929.dev.calendar.HebrewCalendar

/**
 * The daily-learning state of one Hebrew date: a freshly assigned perek
 * (Study), an in-cycle date reviewing the most recently scheduled perek
 * (Review), or a date outside every cycle (None).
 */
enum class LearningDayStatus {
    /** A perek is newly assigned on this date. */
    STUDY,

    /** In-cycle date without its own assignment: reviews the previous perek. */
    REVIEW,

    /** No schedule applies — before the program or inside an inter-cycle gap. */
    NONE,
}

/** The resolved learning state of one Hebrew date. */
data class LearningDay(
    /** Resolution status of the date. */
    val status: LearningDayStatus,

    /** The perek studied or reviewed, null on unscheduled days. */
    val perekId: Int?,

    /** The owning cycle number, null outside every cycle. */
    val cycle: Int?,

    /** Whether the owning cycle is projected beyond confirmed schedule data. */
    val projected: Boolean,
)

/**
 * Immutable multi-cycle 929 schedule resolved from the bundled
 * `tanah_perek_date` rows. Confirmed cycles come straight from stored data;
 * beyond them the established cadence projects forward: each cycle starts on
 * Sunday exactly 1302 days after the previous start, with Sunday–Thursday
 * study days and Friday/Saturday review.
 */
class PerekSchedule internal constructor(
    internal val entriesByDate: Map<Int, ScheduleAssignment>,
    internal val cycleTimelines: Map<Int, CycleTimeline>,
    internal val confirmedSpans: List<ConfirmedSpan>,
) {
    internal data class ScheduleAssignment(
        val perekId: Int,
        val cycle: Int,
        val unixDays: Long,
    )

    internal data class CycleTimeline(
        val startUnixDays: Long,
        val days: LongArray,
        val perekIds: IntArray,
    )

    internal data class ConfirmedSpan(
        val cycle: Int,
        val startUnixDays: Long,
        val endUnixDays: Long,
    )

    /** Whether any confirmed cycle data was loaded at all. */
    fun hasConfirmedCycles(): Boolean = confirmedSpans.isNotEmpty()

    /**
     * The perek a user should learn on [dateNumber] (uniform YYYYMMDD):
     * scheduled days their exact perek, review days the perek being reviewed,
     * unscheduled days nothing — the caller applies the program fallback.
     */
    fun resolveDay(dateNumber: Int): LearningDay {
        entriesByDate[dateNumber]?.let { exact ->
            return LearningDay(LearningDayStatus.STUDY, exact.perekId, exact.cycle, false)
        }
        return resolveUnscheduled(dateNumber)
    }

    private fun resolveUnscheduled(dateNumber: Int): LearningDay {
        val date = HebrewCalendar.HebrewDate.fromDateNumber(dateNumber)
        val unixDays = HebrewCalendar.hebrewToUnixDays(date.year, date.month, date.day) ?: return noneDay()
        val confirmed = confirmedSpans.firstOrNull { unixDays in it.startUnixDays..it.endUnixDays }
        return when {
            confirmed != null -> resolveConfirmedReview(unixDays, confirmed)
            confirmedSpans.isEmpty() || unixDays < confirmedSpans.first().startUnixDays ||
                unixDays <= confirmedSpans.last().endUnixDays ->
                // Before the program, no data at all, or inside a confirmed inter-cycle gap.
                noneDay()
            else -> resolveProjectedDay(unixDays)
        }
    }

    private fun noneDay(): LearningDay = LearningDay(LearningDayStatus.NONE, null, null, false)

    /**
     * The perek for today's learning date with the program fallbacks of the
     * reference implementation: unresolvable or unscheduled dates point at the
     * upcoming cycle's first perek — every cycle starts at perek 1.
     */
    fun todaysPerekId(dateNumber: Int): Int = resolveDay(dateNumber).perekId ?: FIRST_PEREK_ID

    private fun resolveConfirmedReview(unixDays: Long, span: ConfirmedSpan): LearningDay {
        val timeline = cycleTimelines[span.cycle]
        // First index strictly after this day; the entry before it is the reviewed perek.
        val upper = timeline?.days?.binarySearchFirstAfter(unixDays) ?: 0
        return if (timeline == null || upper <= 0) {
            noneDay()
        } else {
            LearningDay(LearningDayStatus.REVIEW, timeline.perekIds[upper - 1], span.cycle, false)
        }
    }

    private fun resolveProjectedDay(unixDays: Long): LearningDay {
        val last = confirmedSpans.last()
        val cyclesAhead = (unixDays - last.startUnixDays) / CYCLE_SPAN_DAYS
        val projectedStart = last.startUnixDays + cyclesAhead * CYCLE_SPAN_DAYS
        val offset = unixDays - projectedStart
        if (offset >= CYCLE_DAYS) {
            // Inside a projected inter-cycle gap.
            return LearningDay(LearningDayStatus.NONE, null, null, false)
        }
        val cycle = last.cycle + cyclesAhead.toInt()
        val week = offset / DAYS_PER_WEEK
        val dayIndex = (offset % DAYS_PER_WEEK).toInt()
        val isStudyDay = dayIndex < STUDY_DAYS_PER_WEEK
        val perekIndex = if (isStudyDay) {
            week * STUDY_DAYS_PER_WEEK + dayIndex
        } else {
            week * STUDY_DAYS_PER_WEEK + (STUDY_DAYS_PER_WEEK - 1)
        }
        return LearningDay(
            if (isStudyDay) LearningDayStatus.STUDY else LearningDayStatus.REVIEW,
            (perekIndex + 1).toInt(),
            cycle,
            true,
        )
    }

    /** Cycle cadence constants of the 929 program. */
    companion object {
        /** Days in one 929 study cycle. */
        const val CYCLE_DAYS = 1299L

        /** Days between consecutive cycle starts — the cycle plus three gap days. */
        const val CYCLE_SPAN_DAYS = 1302L

        /** First perek of every cycle — the fallback for unscheduled resolution. */
        const val FIRST_PEREK_ID = 1

        private const val DAYS_PER_WEEK = 7L
        private const val STUDY_DAYS_PER_WEEK = 5

        private fun LongArray.binarySearchFirstAfter(value: Long): Int {
            var low = 0
            var high = size
            while (low < high) {
                val mid = (low + high) ushr 1
                if (this[mid] <= value) low = mid + 1 else high = mid
            }
            return low
        }
    }
}
