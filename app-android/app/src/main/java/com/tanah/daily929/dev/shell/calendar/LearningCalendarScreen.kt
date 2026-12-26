package com.tanah.daily929.dev.shell.calendar

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.calendar.HebrewCalendar
import com.tanah.daily929.dev.calendar.HebrewDateFormatting
import com.tanah.daily929.dev.calendar.LearningDateResolver
import com.tanah.daily929.dev.calendar.learning.CalendarCell
import com.tanah.daily929.dev.calendar.learning.CalendarMonth
import com.tanah.daily929.dev.calendar.learning.CalendarRow
import com.tanah.daily929.dev.calendar.learning.CalendarSelection
import com.tanah.daily929.dev.calendar.learning.CalendarViewMode
import com.tanah.daily929.dev.calendar.learning.LearningCalendarPolicy
import com.tanah.daily929.dev.calendar.learning.calendarWeeks
import com.tanah.daily929.dev.calendar.learning.initialSelection
import com.tanah.daily929.dev.calendar.learning.normalize
import com.tanah.daily929.dev.calendar.learning.revealIndex
import com.tanah.daily929.dev.calendar.learning.rows
import com.tanah.daily929.dev.calendar.learning.yearLabel
import com.tanah.daily929.dev.catalog.PerekCatalog
import com.tanah.daily929.dev.catalog.PerekSchedule
import com.tanah.daily929.dev.shell.automationResourceId
import java.util.TimeZone
import kotlinx.coroutines.delay

private const val CAPSULE_CLEARANCE_DP = 56
private const val PINNED_CONTROLS_MIN_HEIGHT_DP = 560
private const val DATE_REFRESH_MILLIS = 60_000L

/** Host-supplied layout facts and navigation. */
internal data class LearningCalendarHost(
    val capsuleVisible: Boolean,
    val contentMaxWidthDp: Float,
    val onOpenPerek: (Int) -> Unit,
)

/** The daily learning calendar: month, year and full-cycle views of the 929 schedule. */
@Composable
internal fun LearningCalendarScreen(
    calendar: LearningCalendarState,
    schedule: PerekSchedule?,
    catalog: PerekCatalog?,
    host: LearningCalendarHost,
) {
    var today by remember { mutableIntStateOf(learningToday()) }
    // Keyed on window focus so returning to the app re-reads the date immediately.
    LaunchedEffect(LocalWindowInfo.current.isWindowFocused) {
        while (true) {
            today = learningToday()
            delay(DATE_REFRESH_MILLIS)
        }
    }
    Column(
        modifier = Modifier
            .fillMaxSize()
            .windowInsetsPadding(WindowInsets.safeDrawing)
            .padding(horizontal = 8.dp)
            .padding(top = if (host.capsuleVisible) CAPSULE_CLEARANCE_DP.dp else 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = host.contentMaxWidthDp.dp)
                .fillMaxSize()
                .automationResourceId("CalendarContentColumn"),
        ) {
            if (schedule == null || catalog == null || !schedule.hasConfirmedCycles()) {
                Text("טעינת הלוח נכשלה", color = MaterialTheme.colorScheme.error)
            } else {
                val policy = remember(schedule, today) { LearningCalendarPolicy(schedule, today) }
                val selection = policy.normalize(calendar.selection ?: policy.initialSelection())
                LaunchedEffect(selection) { calendar.show(selection) }
                CalendarBody(policy, catalog, selection, calendar, host.onOpenPerek)
            }
        }
    }
}

private fun learningToday(): Int {
    val timezone = TimeZone.getTimeZone(LearningDateResolver.JERUSALEM_TIMEZONE_ID)
    return LearningDateResolver.learningHebrewDate(System.currentTimeMillis()) { timezone.getOffset(it).toLong() }
        .toDateNumber()
}

@Composable
private fun CalendarBody(
    policy: LearningCalendarPolicy,
    catalog: PerekCatalog,
    selection: CalendarSelection,
    calendar: LearningCalendarState,
    onOpenPerek: (Int) -> Unit,
) {
    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        // Short windows scroll the controls with the grid so it keeps usable space.
        val pinned = maxHeight >= PINNED_CONTROLS_MIN_HEIGHT_DP.dp
        SideEffect { calendar.layOut(if (pinned) 0 else 1) }
        val header: @Composable () -> Unit = {
            Column {
                LearningCalendarControls(policy, selection, calendar::show) { revealed, day ->
                    val month = revealed.month
                    calendar.reveal(revealed, policy.rows(revealed).revealIndex(month, day))
                }
                if (selection.view == CalendarViewMode.MONTH) {
                    WeekdayHeader(CalendarGridStyle.MONTH)
                }
            }
        }
        Column(modifier = Modifier.fillMaxSize()) {
            if (pinned) {
                header()
            }
            val rows = remember(policy, selection) { policy.rows(selection) }
            val shownCycle = selection.cycle.takeIf { selection.view == CalendarViewMode.CYCLE }
            val weeks = remember(policy, catalog, shownCycle) {
                mutableMapOf<CalendarMonth, List<List<CalendarCell?>>>()
            }
            val isMonthView = selection.view == CalendarViewMode.MONTH
            LazyColumn(
                state = calendar.listState,
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f)
                    .automationResourceId(if (isMonthView) "CalendarGrid" else "CalendarGroups"),
            ) {
                if (!pinned) {
                    item(key = "controls") { header() }
                }
                items(rows, key = CalendarRow::key) { row ->
                    when (row) {
                        is CalendarRow.Heading -> MiniMonthHeading(row.month, withYear = shownCycle != null)
                        is CalendarRow.Week -> CalendarWeek(
                            weeks.getOrPut(row.month) {
                                calendarWeeks(policy.days(row.month), catalog, policy.today, shownCycle)
                            }[row.index],
                            if (isMonthView) CalendarGridStyle.MONTH else CalendarGridStyle.MINI,
                            onOpenPerek,
                        )
                    }
                }
                item(key = "legend") { CalendarLegend() }
            }
        }
    }
}

@Composable
private fun MiniMonthHeading(month: CalendarMonth, withYear: Boolean) {
    val name = HebrewDateFormatting.monthName(month.month, HebrewCalendar.isLeapYear(month.year))
    Column(modifier = Modifier.padding(top = 12.dp)) {
        Text(
            text = if (withYear) "$name ${yearLabel(month.year)}" else name,
            style = MaterialTheme.typography.titleSmall,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth().automationResourceId("MiniMonthTitle"),
        )
        WeekdayHeader(CalendarGridStyle.MINI)
    }
}
