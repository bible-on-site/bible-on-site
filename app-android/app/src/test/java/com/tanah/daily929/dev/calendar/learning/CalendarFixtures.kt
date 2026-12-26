package com.tanah.daily929.dev.calendar.learning

import com.tanah.daily929.dev.calendar.HebrewCalendar
import com.tanah.daily929.dev.catalog.CatalogPerek
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.catalog.PerekSchedule
import com.tanah.daily929.dev.catalog.PerekScheduleLoader

/** One confirmed cycle of Sunday-Thursday assignments starting on the first Sunday of Cheshvan 5786. */
internal object CalendarFixtures {
    val start: Long = generateSequence(HebrewCalendar.hebrewToUnixDays(5786, HebrewCalendar.CHESHVAN, 1)!!) { it + 1 }
        .first { HebrewCalendar.dayOfWeek(it) == HebrewCalendar.SUNDAY }

    val schedule: PerekSchedule = PerekScheduleLoader.build(
        (0 until 929).map { index -> Triple(index + 1, 1, date(index / 5 * 7L + index % 5).toString()) },
    )

    val catalog = PerekCatalog(
        (1..929).associateWith { id ->
            val sefer = if (id <= 7) "בראשית" else "שמות"
            CatalogPerek(id, if (id <= 7) 1 else 2, sefer, if (id <= 7) id else id - 7, null, "", 1)
        },
    )

    /** The date number [offset] days after the first cycle starts. */
    fun date(offset: Long): Int = HebrewCalendar.unixDaysToHebrew(start + offset).toDateNumber()

    fun policy(todayOffset: Long = 0) = LearningCalendarPolicy(schedule, date(todayOffset))
}
