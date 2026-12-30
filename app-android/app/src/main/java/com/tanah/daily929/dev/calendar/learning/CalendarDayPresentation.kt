package com.tanah.daily929.dev.calendar.learning

import com.tanah.daily929.dev.calendar.Gematria
import com.tanah.daily929.dev.calendar.HebrewCalendar.HebrewDate
import com.tanah.daily929.dev.calendar.HebrewDateFormatting
import com.tanah.daily929.dev.calendar.LearningDateResolver
import java.util.TimeZone

private val jerusalem = TimeZone.getTimeZone(LearningDateResolver.JERUSALEM_TIMEZONE_ID)

internal fun jerusalemLearningDate(utcMillis: Long): Int =
    LearningDateResolver.learningHebrewDate(utcMillis) { jerusalem.getOffset(it).toLong() }.toDateNumber()

internal fun CalendarCell.dayLabel(date: HebrewDate): String =
    Gematria.toLetters(date.day) + if (isEstimated) "*" else ""

internal fun CalendarCell.todayDescription(): String = description + if (isToday) " (היום)" else ""

internal fun CalendarCell.shabbatDescription(date: HebrewDate): String =
    "שבת, ${HebrewDateFormatting.formatDateNumber(date.toDateNumber())} - חזרה: $source" +
        if (isEstimated) " (משוער)" else ""
