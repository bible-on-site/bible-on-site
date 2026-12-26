package com.tanah.daily929.dev.shell.calendar

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.calendar.HebrewCalendar
import com.tanah.daily929.dev.calendar.HebrewDateFormatting
import com.tanah.daily929.dev.calendar.learning.CalendarMonth
import com.tanah.daily929.dev.calendar.learning.CalendarSelection
import com.tanah.daily929.dev.calendar.learning.CalendarViewMode
import com.tanah.daily929.dev.calendar.learning.LearningCalendarPolicy
import com.tanah.daily929.dev.calendar.learning.canGoBack
import com.tanah.daily929.dev.calendar.learning.canGoForward
import com.tanah.daily929.dev.calendar.learning.cycle
import com.tanah.daily929.dev.calendar.learning.cycleLabel
import com.tanah.daily929.dev.calendar.learning.cycleName
import com.tanah.daily929.dev.calendar.learning.displayedCycle
import com.tanah.daily929.dev.calendar.learning.goBack
import com.tanah.daily929.dev.calendar.learning.goForward
import com.tanah.daily929.dev.calendar.learning.goToToday
import com.tanah.daily929.dev.calendar.learning.revealMonth
import com.tanah.daily929.dev.calendar.learning.selectCycle
import com.tanah.daily929.dev.calendar.learning.selectView
import com.tanah.daily929.dev.calendar.learning.yearLabel
import com.tanah.daily929.dev.shell.automationResourceId

private const val MIN_TOUCH_TARGET = 48

private val VIEW_BUTTONS = listOf(
    Triple(CalendarViewMode.MONTH, "חודשי", "CalendarViewMonth" to "תצוגה חודשית"),
    Triple(CalendarViewMode.YEAR, "שנתי", "CalendarViewYear" to "תצוגה שנתית"),
    Triple(CalendarViewMode.CYCLE, "מחזור מלא", "CalendarViewCycle" to "תצוגת מחזור מלא"),
)

/** Title, view switcher, period navigation and pickers. */
@Composable
internal fun LearningCalendarControls(
    policy: LearningCalendarPolicy,
    selection: CalendarSelection,
    onSelect: (CalendarSelection) -> Unit,
    onExport: () -> Unit,
    onReveal: (CalendarSelection, Int?) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(
            text = "לוח לימוד יומי",
            style = MaterialTheme.typography.titleLarge,
            modifier = Modifier.semantics { heading() },
        )
        ViewSwitcher(selection.view) { onSelect(policy.selectView(selection, it)) }
        PeriodNavigation(policy, selection, onSelect) { onReveal(policy.goToToday(selection), policy.today) }
        PeriodPickers(
            policy = policy,
            selection = selection,
            onMonth = { onReveal(policy.revealMonth(selection, it), null) },
            onCycle = { onReveal(it, null) },
        )
        val canExport = policy.canExport(selection)
        TextButton(
            onClick = onExport,
            enabled = canExport,
            modifier = Modifier.automationResourceId("CalendarDownloadPdf", "הורדת לוח הלימוד כ-PDF"),
        ) { Text("הורדת PDF") }
        if (!canExport) {
            Text(
                "ייצוא PDF זמין למחזור הנוכחי ולמחזור הבא החל משנה לפני תחילתו",
                style = MaterialTheme.typography.bodySmall,
            )
        }
    }
}

@Composable
private fun ViewSwitcher(view: CalendarViewMode, onView: (CalendarViewMode) -> Unit) {
    SingleChoiceSegmentedButtonRow(modifier = Modifier.fillMaxWidth()) {
        VIEW_BUTTONS.forEachIndexed { index, (mode, label, automation) ->
            SegmentedButton(
                selected = view == mode,
                onClick = { onView(mode) },
                shape = SegmentedButtonDefaults.itemShape(index, VIEW_BUTTONS.size),
                modifier = Modifier.automationResourceId(automation.first, automation.second),
                icon = {},
            ) {
                Text(label)
            }
        }
    }
}

@Composable
private fun PeriodNavigation(
    policy: LearningCalendarPolicy,
    selection: CalendarSelection,
    onSelect: (CalendarSelection) -> Unit,
    onToday: () -> Unit,
) {
    val cycle = policy.displayedCycle(selection)
    val month = selection.month
    val title = when {
        selection.view == CalendarViewMode.YEAR -> "שנת ${yearLabel(month.year)}"
        selection.view == CalendarViewMode.CYCLE && cycle != null -> cycleLabel(cycle)
        else -> "${monthName(month.year, month.month)} ${yearLabel(month.year)}"
    }
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
        // The shell is pinned RTL: the previous button sits on the right and points right.
        IconButton(
            onClick = { onSelect(policy.goBack(selection)) },
            enabled = policy.canGoBack(selection),
            modifier = Modifier.automationResourceId("CalendarPrevMonth", "חודש קודם"),
        ) {
            Icon(painterResource(R.drawable.ic_calendar_chevron_right), contentDescription = null)
        }
        Text(
            text = title,
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center,
            modifier = Modifier.weight(1f),
        )
        IconButton(
            onClick = { onSelect(policy.goForward(selection)) },
            enabled = policy.canGoForward(selection),
            modifier = Modifier.automationResourceId("CalendarNextMonth", "חודש הבא"),
        ) {
            Icon(painterResource(R.drawable.ic_calendar_chevron_left), contentDescription = null)
        }
        TextButton(
            onClick = onToday,
            modifier = Modifier.automationResourceId("CalendarToday", "חזרה לחודש הנוכחי"),
        ) {
            Text("היום")
        }
    }
}

@Composable
private fun PeriodPickers(
    policy: LearningCalendarPolicy,
    selection: CalendarSelection,
    onMonth: (CalendarMonth) -> Unit,
    onCycle: (CalendarSelection) -> Unit,
) {
    val month = selection.month
    val cycle = policy.displayedCycle(selection)
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        CalendarPicker(
            label = monthName(month.year, month.month),
            options = policy.months(month.year).map { it.month to monthName(it.year, it.month) },
            onPick = { onMonth(month.copy(month = it)) },
            modifier = Modifier.weight(1f).automationResourceId("CalendarMonthPicker"),
        )
        CalendarPicker(
            label = yearLabel(month.year),
            options = (policy.minMonth.year..policy.maxMonth.year).map { it to yearLabel(it) },
            onPick = { onMonth(month.copy(year = it)) },
            modifier = Modifier.weight(1f).automationResourceId("CalendarYearPicker"),
        )
        CalendarPicker(
            label = cycle?.let(::cycleName) ?: "מחזור",
            options = (1..policy.nextCycle.number).map { it to cycleName(policy.schedule.cycle(it)) },
            onPick = { onCycle(policy.selectCycle(selection, it)) },
            modifier = Modifier.weight(1f).automationResourceId("CalendarCyclePicker"),
        )
    }
    // The full-cycle heading already carries the range.
    if (selection.view != CalendarViewMode.CYCLE && cycle != null) {
        Text(
            text = cycleLabel(cycle),
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

private fun monthName(year: Int, month: Int): String =
    HebrewDateFormatting.monthName(month, HebrewCalendar.isLeapYear(year))

@Composable
private fun CalendarPicker(
    label: String,
    options: List<Pair<Int, String>>,
    onPick: (Int) -> Unit,
    modifier: Modifier,
) {
    var expanded by remember { mutableStateOf(false) }
    Box(modifier = modifier) {
        OutlinedButton(
            onClick = { expanded = true },
            contentPadding = PaddingValues(horizontal = 8.dp),
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = MIN_TOUCH_TARGET.dp)
                .semantics { contentDescription = label },
        ) {
            Text(label, maxLines = 2, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            options.forEach { (value, text) ->
                DropdownMenuItem(
                    // The popup window would otherwise order a trailing geresh left to right.
                    text = { Text(text, style = LocalTextStyle.current.copy(textDirection = TextDirection.Rtl)) },
                    onClick = {
                        expanded = false
                        onPick(value)
                    },
                )
            }
        }
    }
}
