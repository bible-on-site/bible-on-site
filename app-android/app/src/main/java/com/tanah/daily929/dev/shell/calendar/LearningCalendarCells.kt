package com.tanah.daily929.dev.shell.calendar

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.material3.MaterialTheme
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

private const val CELL_HEIGHT = 58
private const val CELL_CORNER = 6
private const val DIMMED_ALPHA = 0.3f
private const val DASH = 3

private val WEEKDAYS =
    listOf("א" to "ראשון", "ב" to "שני", "ג" to "שלישי", "ד" to "רביעי", "ה" to "חמישי", "ו" to "שישי", "ש" to "שבת")

/** Which surface a week row belongs to; grouped mini-months expose per-part automation ids. */
internal enum class CalendarGridStyle(val weekId: String) {
    MONTH("MonthWeek"),
    MINI("MiniMonthWeek"),
}

@Composable
internal fun WeekdayHeader(style: CalendarGridStyle) {
    Row(modifier = Modifier.fillMaxWidth()) {
        WEEKDAYS.forEach { (letter, name) ->
            val modifier = Modifier.weight(1f)
            Text(
                text = letter,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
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
        cells.forEach { cell ->
            if (cell == null) {
                Spacer(modifier = Modifier.weight(1f).heightIn(min = CELL_HEIGHT.dp))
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
    val surface = modifier
        .padding(1.dp)
        .heightIn(min = CELL_HEIGHT.dp)
        .alpha(if (cell.isDimmed) DIMMED_ALPHA else 1f)
        .cellFrame(cell)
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
        }).padding(2.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        DayCellContent(cell, style, perekId?.let { { date -> onOpen(date, it) } })
    }
}

@Composable
private fun DayCellContent(cell: CalendarCell, style: CalendarGridStyle, onOpen: ((HebrewDate) -> Unit)?) {
    Row(modifier = Modifier.fillMaxWidth()) {
        listOfNotNull(cell.date, cell.shabbatDate).forEach { date ->
            val numeral = Modifier.weight(1f).miniPart(style, "MiniMonthDayText")
            Text(
                text = cell.dayLabel(date),
                fontSize = 15.sp,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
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
            fontSize = 10.sp,
            lineHeight = 12.sp,
            textAlign = TextAlign.Center,
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.miniPart(style, "MiniMonthDaySource"),
        )
    }
    if (cell.isReview) {
        Text(
            text = "חזרה",
            fontSize = 9.sp,
            lineHeight = 11.sp,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.miniPart(style, "MiniMonthReviewBadge"),
        )
    }
}

private fun Modifier.miniPart(style: CalendarGridStyle, name: String): Modifier =
    if (style == CalendarGridStyle.MINI) automationResourceId(name) else this

@Composable
private fun Modifier.cellFrame(cell: CalendarCell): Modifier {
    val shape = RoundedCornerShape(CELL_CORNER.dp)
    val outline = MaterialTheme.colorScheme.outlineVariant
    val fill = if (cell.perekId == null || cell.isReview) {
        Color.Transparent
    } else {
        MaterialTheme.colorScheme.surfaceContainerHigh
    }
    val filled = clip(shape).background(fill, shape)
    return when {
        cell.isToday -> filled.border(2.dp, MaterialTheme.colorScheme.primary, shape)
        cell.isReview -> filled.dashedBorder(outline)
        else -> filled.border(1.dp, outline, shape)
    }
}

private fun Modifier.dashedBorder(color: Color): Modifier = drawBehind {
    val dash = DASH.dp.toPx()
    drawRoundRect(
        color = color,
        cornerRadius = CornerRadius(CELL_CORNER.dp.toPx()),
        style = Stroke(width = 2.dp.toPx(), pathEffect = PathEffect.dashPathEffect(floatArrayOf(dash, dash))),
    )
}

/** Key to the cell treatments. */
@Composable
internal fun CalendarLegend() {
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val shape = RoundedCornerShape(3.dp)
        val outline = MaterialTheme.colorScheme.outlineVariant
        LegendEntry("יום לימוד", Modifier.background(MaterialTheme.colorScheme.surfaceContainerHigh, shape))
        LegendEntry("יום חזרה", Modifier.dashedBorder(outline))
        LegendEntry("לא משובץ", Modifier.border(1.dp, outline, shape))
        Text("* משוער", fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun LegendEntry(label: String, modifier: Modifier) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        Spacer(modifier = Modifier.size(12.dp).then(modifier))
        Text(label, fontSize = 11.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
