package com.tanah.daily929.dev.calendar.learning

import com.tanah.daily929.dev.calendar.learning.CalendarFixtures.catalog
import com.tanah.daily929.dev.calendar.learning.CalendarFixtures.date
import com.tanah.daily929.dev.calendar.learning.CalendarFixtures.policy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Cell labels, merged weekends and markings. */
class LearningCalendarLayoutTest {

    private fun weeks(offset: Long, shownCycle: Int? = null) = calendarWeeks(
        policy(offset).days(CalendarMonth.of(date(offset))),
        catalog,
        date(offset),
        shownCycle,
    )

    private fun todayCell(offset: Long) = weeks(offset).flatten().filterNotNull().single { it.isToday }

    /** Every week covers seven columns, merged blocks included. */
    @Test
    fun `every week covers seven columns`() {
        assertTrue(weeks(0).all { week -> week.sumOf { it?.span ?: 1 } == 7 })
    }

    /** A study day shows its perek and today marking. */
    @Test
    fun `study day is today with its source`() {
        val cell = todayCell(1)

        assertEquals("בראשית ב", cell.source)
        assertEquals(2, cell.perekId)
        assertFalse(cell.isReview)
        assertFalse(cell.isEstimated)
        assertTrue(cell.description.startsWith("יום שני, "))
        assertTrue(cell.description.endsWith(" - בראשית ב"))
    }

    /** Friday and Shabbat merge into one review block listing the week. */
    @Test
    fun `review weekend merges with the week range`() {
        val cell = todayCell(13)

        assertEquals(2, cell.span)
        assertTrue(cell.isReview)
        assertEquals(10, cell.perekId)
        assertEquals("בראשית ו - שמות ג", cell.source)
        assertTrue(cell.description.startsWith("יום שישי, "))
        assertTrue(cell.description.contains(" - שבת "))
        assertTrue(cell.description.endsWith(" - חזרה: בראשית ו - שמות ג"))
    }

    /** Projected days are marked estimated, visibly and aloud. */
    @Test
    fun `projected day is estimated`() {
        val cell = todayCell(1302)

        assertTrue(cell.isEstimated)
        assertTrue(cell.description.endsWith(" (משוער)"))
    }

    /** Unscheduled days are not tappable. */
    @Test
    fun `gap day is unscheduled`() {
        val cell = todayCell(1299)

        assertNull(cell.perekId)
        assertTrue(cell.description.endsWith(" - לא משובץ"))
    }

    /** The full-cycle view dims days of other cycles. */
    @Test
    fun `days outside the shown cycle are dimmed`() {
        val cells = weeks(1302, shownCycle = 2).flatten().filterNotNull()

        assertFalse(cells.single { it.isToday }.isDimmed)
        assertTrue(weeks(1298, shownCycle = 2).flatten().filterNotNull().single { it.isToday }.isDimmed)
    }

    /** Names carry the Hebrew numeral and the estimated flag. */
    @Test
    fun `cycle and year labels use Hebrew numerals`() {
        assertEquals("מחזור ה'", cycleName(StudyCycle(5, date(0), date(1298), false)))
        assertEquals("מחזור ט\"ו (משוער)", cycleName(StudyCycle(15, date(0), date(1298), true)))
        assertEquals("ה'תשפו", yearLabel(5786))
        assertTrue(cycleLabel(policy().nextCycle).startsWith("מחזור ב' (משוער): "))
    }

    /** Ranges collapse only within a sefer. */
    @Test
    fun `range source collapses consecutive perakim`() {
        assertEquals("בראשית ז - שמות א", catalog.rangeSource(listOf(7, 8)))
        assertEquals("בראשית ב-ד ושמות ב", catalog.rangeSource(listOf(2, 3, 4, 9)))
        assertEquals("בראשית א ובראשית ג", catalog.rangeSource(listOf(1, 3)))
        assertEquals("", catalog.rangeSource(emptyList()))
    }
}
