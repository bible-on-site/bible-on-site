package com.tanah.daily929.dev.shell.calendar

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.calendar.HebrewCalendar.HebrewDate
import com.tanah.daily929.dev.calendar.learning.CalendarCell
import com.tanah.daily929.dev.calendar.learning.dayLabel
import com.tanah.daily929.dev.calendar.learning.shabbatDescription
import com.tanah.daily929.dev.calendar.learning.todayDescription
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.theme.CalendarCellDark
import com.tanah.daily929.dev.shell.theme.CalendarCellLight
import com.tanah.daily929.dev.shell.theme.MauiAccentOnDark
import com.tanah.daily929.dev.shell.theme.MauiGray100
import com.tanah.daily929.dev.shell.theme.MauiGray300
import com.tanah.daily929.dev.shell.theme.MauiGray400
import com.tanah.daily929.dev.shell.theme.MauiGray500
import com.tanah.daily929.dev.shell.theme.MauiGray575
import com.tanah.daily929.dev.shell.theme.MauiGray900
import com.tanah.daily929.dev.shell.theme.MauiPrimary

private const val CELL_HEIGHT = 58
private const val MINI_CELL_HEIGHT = 26
private const val CELL_CORNER = 6
private const val MINI_CELL_CORNER = 4
private const val DIMMED_ALPHA = 0.3f
private const val DASH = 3

private val WEEKDAYS =
    listOf("א" to "ראשון", "ב" to "שני", "ג" to "שלישי", "ד" to "רביעי", "ה" to "חמישי", "ו" to "שישי", "ש" to "שבת")

/** Which surface a week row belongs to; grouped mini-months expose per-part automation ids. */
internal enum class CalendarGridStyle(val weekId: String) {
    MONTH("MonthWeek"),
    MINI("MiniMonthWeek"),
}

/** Exact MAUI cell dimensions and typography of one calendar grid kind. */
internal data class CalendarGridMetrics(
    val cellHeightDp: Int,
    val cornerDp: Int,
    val innerPaddingDp: Int,
    val weekdayFontSp: Int,
    val dayFontSp: Int,
    val sourceFontSp: Int,
    val reviewFontSp: Int,
)

/** Resolves the month or grouped-mini-month visual metrics. */
internal fun calendarGridMetrics(style: CalendarGridStyle): CalendarGridMetrics =
    if (style == CalendarGridStyle.MINI) {
        CalendarGridMetrics(
            cellHeightDp = MINI_CELL_HEIGHT,
            cornerDp = MINI_CELL_CORNER,
            innerPaddingDp = 1,
            weekdayFontSp = 9,
            dayFontSp = 11,
            sourceFontSp = 9,
            reviewFontSp = 8,
        )
    } else {
        CalendarGridMetrics(
            cellHeightDp = CELL_HEIGHT,
            cornerDp = CELL_CORNER,
            innerPaddingDp = 2,
            weekdayFontSp = 14,
            dayFontSp = 15,
            sourceFontSp = 10,
            reviewFontSp = 9,
        )
    }

/** Exact neutral/brand calendar palette in one theme. */
internal data class LearningCalendarPalette(
    val learningSurface: Color,
    val outline: Color,
    val today: Color,
    val text: Color,
    val secondaryText: Color,
    val reviewText: Color,
    val accent: Color,
)

/** Resolves the MAUI light or dark calendar palette. */
internal fun learningCalendarPalette(dark: Boolean): LearningCalendarPalette =
    if (dark) {
        LearningCalendarPalette(
            learningSurface = CalendarCellDark,
            outline = MauiGray575,
            today = MauiAccentOnDark,
            text = MauiGray100,
            secondaryText = MauiGray300,
            reviewText = MauiGray400,
            accent = MauiAccentOnDark,
        )
    } else {
        LearningCalendarPalette(
            learningSurface = CalendarCellLight,
            outline = MauiGray300,
            today = MauiPrimary,
            text = MauiGray900,
            secondaryText = MauiGray575,
            reviewText = MauiGray500,
            accent = MauiPrimary,
        )
    }

@Composable
internal fun WeekdayHeader(style: CalendarGridStyle) {
    val metrics = calendarGridMetrics(style)
    val palette = learningCalendarPalette(isSystemInDarkTheme())
    Row(modifier = Modifier.fillMaxWidth()) {
        WEEKDAYS.forEach { (letter, name) ->
            val modifier = Modifier.weight(1f)
            Text(
                text = letter,
                fontSize = metrics.weekdayFontSp.sp,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
                color = palette.secondaryText,
                modifier = if (style == CalendarGridStyle.MINI) {
                    modifier.automationResourceId("MiniMonthWeekday", name)
                } else {
                    modifier.semantics { contentDescription = name }
                },
            )
        }
    }
}

/** One week; the forced-RTL layout places its first cell, Sunday, on the right. */
@Composable
internal fun CalendarWeek(cells: List<CalendarCell?>, style: CalendarGridStyle, onOpen: (HebrewDate, Int) -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(IntrinsicSize.Min)
            .automationResourceId(style.weekId),
    ) {
        val cellHeight = calendarGridMetrics(style).cellHeightDp
        cells.forEach { cell ->
            if (cell == null) {
                Spacer(modifier = Modifier.weight(1f).heightIn(min = cellHeight.dp))
            } else {
                DayCell(cell, style, onOpen, Modifier.weight(cell.span.toFloat()).fillMaxHeight())
            }
        }
    }
}

@Composable
private fun DayCell(
    cell: CalendarCell,
    style: CalendarGridStyle,
    onOpen: (HebrewDate, Int) -> Unit,
    modifier: Modifier,
) {
    val perekId = cell.perekId
    val description = cell.todayDescription()
    val cellHeight = calendarGridMetrics(style).cellHeightDp
    val surface = modifier
        .padding(1.dp)
        .heightIn(min = cellHeight.dp)
        .alpha(if (cell.isDimmed) DIMMED_ALPHA else 1f)
        .cellFrame(cell, style)
    val interactive = if (perekId == null) {
        surface.semantics(mergeDescendants = true) { contentDescription = description }
    } else {
        surface
            .clickable { onOpen(cell.date, perekId) }
            .semantics { contentDescription = description }
    }
    Column(
        modifier = (if (style == CalendarGridStyle.MINI) {
            interactive.automationResourceId("MiniMonthDay")
        } else {
            interactive
        }).padding(calendarGridMetrics(style).innerPaddingDp.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        DayCellContent(cell, style, perekId?.let { { date -> onOpen(date, it) } })
    }
}

@Composable
private fun DayCellContent(cell: CalendarCell, style: CalendarGridStyle, onOpen: ((HebrewDate) -> Unit)?) {
    val palette = learningCalendarPalette(isSystemInDarkTheme())
    val metrics = calendarGridMetrics(style)
    val dayFont = metrics.dayFontSp.sp
    val sourceFont = metrics.sourceFontSp.sp
    val reviewFont = metrics.reviewFontSp.sp
    Row(modifier = Modifier.fillMaxWidth()) {
        listOfNotNull(cell.date, cell.shabbatDate).forEach { date ->
            val numeral = Modifier.weight(1f).miniPart(style, "MiniMonthDayText")
            Text(
                text = cell.dayLabel(date),
                fontSize = dayFont,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
                color = palette.text,
                modifier = if (date == cell.shabbatDate && onOpen != null) {
                    numeral.clickable { onOpen(date) }.semantics {
                        contentDescription = cell.shabbatDescription(date)
                    }
                } else {
                    numeral
                },
            )
        }
    }
    // Days outside the shown cycle are date-only.
    if (cell.isDimmed) {
        return
    }
    if (cell.source.isNotEmpty()) {
        Text(
            text = cell.source,
            fontSize = sourceFont,
            lineHeight = if (style == CalendarGridStyle.MINI) 10.sp else 12.sp,
            textAlign = TextAlign.Center,
            color = palette.accent,
            modifier = Modifier.miniPart(style, "MiniMonthDaySource"),
        )
    }
    if (cell.isReview) {
        Text(
            text = "חזרה",
            fontSize = reviewFont,
            lineHeight = if (style == CalendarGridStyle.MINI) 9.sp else 11.sp,
            fontWeight = FontWeight.Bold,
            color = palette.reviewText,
            modifier = Modifier.miniPart(style, "MiniMonthReviewBadge"),
        )
    }
}

private fun Modifier.miniPart(style: CalendarGridStyle, name: String): Modifier =
    if (style == CalendarGridStyle.MINI) automationResourceId(name) else this

@Composable
private fun Modifier.cellFrame(cell: CalendarCell, style: CalendarGridStyle): Modifier {
    val palette = learningCalendarPalette(isSystemInDarkTheme())
    val corner = calendarGridMetrics(style).cornerDp
    val shape = RoundedCornerShape(corner.dp)
    val outline = palette.outline
    val fill = if (cell.perekId == null || cell.isReview) {
        Color.Transparent
    } else {
        palette.learningSurface
    }
    val filled = clip(shape).background(fill, shape)
    return when {
        cell.isToday -> filled.border(2.dp, palette.today, shape)
        cell.isReview -> filled.dashedBorder(outline, corner)
        cell.perekId == null -> filled
        else -> filled.border(1.dp, outline, shape)
    }
}

private fun Modifier.dashedBorder(color: Color, corner: Int = CELL_CORNER): Modifier = drawBehind {
    val dash = DASH.dp.toPx()
    drawRoundRect(
        color = color,
        cornerRadius = CornerRadius(corner.dp.toPx()),
        style = Stroke(width = 2.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(dash, dash))),
    )
}

/** Key to the cell treatments. */
@Composable
internal fun CalendarLegend() {
    val palette = learningCalendarPalette(isSystemInDarkTheme())
    Row(
        modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val shape = RoundedCornerShape(3.dp)
        val outline = palette.outline
        val ink = palette.secondaryText
        LegendEntry(
            "יום לימוד",
            Modifier.background(palette.learningSurface, shape),
            ink,
        )
        LegendEntry("יום חזרה", Modifier.dashedBorder(outline, corner = 3), ink)
        LegendEntry("לא משובץ", Modifier, ink)
    }
}

@Composable
private fun LegendEntry(label: String, modifier: Modifier, ink: Color) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Spacer(modifier = Modifier.size(12.dp).then(modifier))
        Text(label, fontSize = 11.sp, color = ink)
    }
}
