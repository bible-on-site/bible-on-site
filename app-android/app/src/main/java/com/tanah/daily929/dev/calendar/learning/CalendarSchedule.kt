package com.tanah.daily929.dev.calendar.learning

import com.tanah.daily929.dev.calendar.HebrewCalendar
import com.tanah.daily929.dev.catalog.LearningDayStatus
import com.tanah.daily929.dev.catalog.PerekSchedule

private const val DAYS_PER_WEEK = 7L
private const val STUDY_DAYS_PER_WEEK = 5
private const val PERAKIM_PER_CYCLE = 929

/** One 929 study cycle with its first and last dates as uniform YYYYMMDD numbers. */
data class StudyCycle(
    /** 1-based cycle number. */
    val number: Int,
    /** First day of the cycle. */
    val startDate: Int,
    /** Last day of the cycle. */
    val endDate: Int,
    /** Whether the cycle is projected beyond confirmed schedule data. */
    val projected: Boolean,
)

/** One calendar date with its learning assignment. */
data class CalendarDay(
    /** Uniform YYYYMMDD date number. */
    val dateNumber: Int,
    /** Day of the Hebrew month. */
    val dayOfMonth: Int,
    /** Weekday, 0=Sunday..6=Saturday. */
    val dayOfWeek: Int,
    /** Resolution status of the date. */
    val status: LearningDayStatus,
    /** The perek studied or last reviewed, null on unscheduled days. */
    val perekId: Int?,
    /** The owning cycle number, null outside every cycle. */
    val cycle: Int?,
    /** Whether the date belongs to a projected cycle. */
    val projected: Boolean,
    /** Every perek studied in the reviewed week, empty on other days. */
    val reviewPerekIds: List<Int>,
)

/** Unix-epoch day of a uniform YYYYMMDD date number that exists in the calendar. */
internal fun unixDaysOf(dateNumber: Int): Long {
    val date = HebrewCalendar.HebrewDate.fromDateNumber(dateNumber)
    return requireNotNull(HebrewCalendar.hebrewToUnixDays(date.year, date.month, date.day)) {
        "Not a Hebrew date: $dateNumber"
    }
}

private fun studyCycle(number: Int, startUnixDays: Long, projected: Boolean) = StudyCycle(
    number = number,
    startDate = HebrewCalendar.unixDaysToHebrew(startUnixDays).toDateNumber(),
    endDate = HebrewCalendar.unixDaysToHebrew(startUnixDays + PerekSchedule.CYCLE_DAYS - 1).toDateNumber(),
    projected = projected,
)

/** The confirmed or projected cycle [number]; requires loaded confirmed data. */
fun PerekSchedule.cycle(number: Int): StudyCycle {
    confirmedSpans.firstOrNull { it.cycle == number }?.let {
        return studyCycle(number, it.startUnixDays, projected = false)
    }
    val last = confirmedSpans.last()
    val anchor = if (number > last.cycle) last else confirmedSpans.first()
    val start = anchor.startUnixDays + (number - anchor.cycle) * PerekSchedule.CYCLE_SPAN_DAYS
    return studyCycle(number, start, projected = true)
}

/** The cycle containing [dateNumber], null before the program and inside gaps. */
fun PerekSchedule.cycleForDate(dateNumber: Int): StudyCycle? {
    val day = unixDaysOf(dateNumber)
    val confirmed = confirmedSpans.firstOrNull { day in it.startUnixDays..it.endUnixDays }
    val last = confirmedSpans.lastOrNull()
    return when {
        confirmed != null -> cycle(confirmed.cycle)
        last == null || day <= last.endUnixDays -> null
        (day - last.startUnixDays) % PerekSchedule.CYCLE_SPAN_DAYS >= PerekSchedule.CYCLE_DAYS -> null
        else -> cycle(last.cycle + ((day - last.startUnixDays) / PerekSchedule.CYCLE_SPAN_DAYS).toInt())
    }
}

/** The cycle containing [dateNumber], otherwise the next one to start. */
fun PerekSchedule.cycleForDateOrUpcoming(dateNumber: Int): StudyCycle =
    cycleForDate(dateNumber) ?: upcomingCycle(unixDaysOf(dateNumber))

private fun PerekSchedule.upcomingCycle(day: Long): StudyCycle {
    val confirmed = confirmedSpans.firstOrNull { it.startUnixDays > day }
    val last = confirmedSpans.last()
    val projected = last.cycle + ((day - last.startUnixDays) / PerekSchedule.CYCLE_SPAN_DAYS).toInt() + 1
    return cycle(confirmed?.cycle ?: projected)
}

/** The learning assignment of the existing date [dateNumber]. */
fun PerekSchedule.calendarDay(dateNumber: Int): CalendarDay {
    val unixDays = unixDaysOf(dateNumber)
    val resolved = resolveDay(dateNumber)
    val day = CalendarDay(
        dateNumber = dateNumber,
        dayOfMonth = HebrewCalendar.HebrewDate.fromDateNumber(dateNumber).day,
        dayOfWeek = HebrewCalendar.dayOfWeek(unixDays),
        status = resolved.status,
        perekId = resolved.perekId,
        cycle = resolved.cycle,
        projected = resolved.projected,
        reviewPerekIds = emptyList(),
    )
    return if (day.status == LearningDayStatus.REVIEW) {
        day.copy(reviewPerekIds = reviewedPerekIds(day, unixDays))
    } else {
        day
    }
}

private fun PerekSchedule.reviewedPerekIds(day: CalendarDay, unixDays: Long): List<Int> {
    if (day.projected) {
        val start = unixDaysOf(cycle(requireNotNull(day.cycle)).startDate)
        val studied = ((unixDays - start) / DAYS_PER_WEEK).toInt() * STUDY_DAYS_PER_WEEK
        return List(minOf(STUDY_DAYS_PER_WEEK, PERAKIM_PER_CYCLE - studied)) { studied + it + 1 }
    }
    val timeline = cycleTimelines.getValue(requireNotNull(day.cycle))
    val weekStart = unixDays - day.dayOfWeek
    val thisWeek = timeline.days.indices
        .filter { timeline.days[it] >= weekStart && timeline.days[it] < unixDays }
        .map { timeline.perekIds[it] }
    return thisWeek.ifEmpty { listOfNotNull(day.perekId) }
}
