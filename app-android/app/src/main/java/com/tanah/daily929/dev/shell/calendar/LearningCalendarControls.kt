package com.tanah.daily929.dev.shell.calendar

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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
import com.tanah.daily929.dev.shell.FluentGlyph
import com.tanah.daily929.dev.shell.FluentIcons
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.theme.ActionStrokeDark
import com.tanah.daily929.dev.shell.theme.ActionStrokeLight
import com.tanah.daily929.dev.shell.theme.ActionSurfaceDark
import com.tanah.daily929.dev.shell.theme.MauiAccentOnDark
import com.tanah.daily929.dev.shell.theme.MauiGray100
import com.tanah.daily929.dev.shell.theme.MauiGray300
import com.tanah.daily929.dev.shell.theme.MauiGray575
import com.tanah.daily929.dev.shell.theme.MauiGray900
import com.tanah.daily929.dev.shell.theme.MauiPrimary

private const val MIN_TOUCH_TARGET = 48
private val CalendarPrimary = MauiPrimary
private val CalendarAccentDark = MauiAccentOnDark

private data class CalendarPalette(
    val surface: Color,
    val ink: Color,
    val stroke: Color,
    val text: Color,
    val secondaryText: Color,
)

@Composable
private fun calendarPalette(): CalendarPalette {
    val dark = isSystemInDarkTheme()
    return CalendarPalette(
        surface = if (dark) ActionSurfaceDark else Color.White,
        ink = if (dark) CalendarAccentDark else CalendarPrimary,
        stroke = if (dark) ActionStrokeDark else ActionStrokeLight,
        text = if (dark) MauiGray100 else MauiGray900,
        secondaryText = if (dark) MauiGray300 else MauiGray575,
    )
}

private val VIEW_BUTTONS = listOf(
    Triple(CalendarViewMode.MONTH, "חודשי", "CalendarViewMonth" to "תצוגה חודשית"),
    Triple(CalendarViewMode.YEAR, "שנתי", "CalendarViewYear" to "תצוגה שנתית"),
    Triple(CalendarViewMode.CYCLE, "מחזור מלא", "CalendarViewCycle" to "תצוגת מחזור מלא"),
)

/** View switcher, period navigation and pickers, mirroring the MAUI control rows. */
@Composable
internal fun LearningCalendarControls(
    policy: LearningCalendarPolicy,
    selection: CalendarSelection,
    onSelect: (CalendarSelection) -> Unit,
    onExport: () -> Unit,
    onReveal: (CalendarSelection, Int?) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        ViewSwitcher(selection.view) { onSelect(policy.selectView(selection, it)) }
        PeriodNavigation(
            policy = policy,
            selection = selection,
            onSelect = onSelect,
            onExport = onExport,
            onMonth = { onReveal(policy.revealMonth(selection, it), null) },
        ) {
            onReveal(policy.goToToday(selection), policy.today)
        }
        PeriodTitle(policy, selection)
        CyclePickerRow(policy, selection) { onReveal(it, null) }
    }
}

@Composable
private fun ViewSwitcher(view: CalendarViewMode, onView: (CalendarViewMode) -> Unit) {
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        VIEW_BUTTONS.forEach { (mode, label, automation) ->
            CalendarToggleButton(
                label = label,
                selected = view == mode,
                automationId = automation.first,
                description = automation.second,
                modifier = Modifier.weight(1f),
            ) {
                onView(mode)
            }
        }
    }
}

@Composable
private fun CalendarToggleButton(
    label: String,
    selected: Boolean,
    automationId: String,
    description: String,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    val palette = calendarPalette()
    OutlinedButton(
        onClick = onClick,
        modifier = modifier
            .heightIn(min = MIN_TOUCH_TARGET.dp)
            .automationResourceId(automationId, description),
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, if (selected) CalendarPrimary else palette.stroke),
        colors = ButtonDefaults.outlinedButtonColors(
            containerColor = if (selected) CalendarPrimary else palette.surface,
            contentColor = if (selected) Color.White else palette.ink,
        ),
        contentPadding = PaddingValues(horizontal = 8.dp),
    ) {
        Text(label, fontSize = 14.sp)
    }
}

@Composable
private fun PeriodNavigation(
    policy: LearningCalendarPolicy,
    selection: CalendarSelection,
    onSelect: (CalendarSelection) -> Unit,
    onExport: () -> Unit,
    onMonth: (CalendarMonth) -> Unit,
    onToday: () -> Unit,
) {
    val month = selection.month
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        CalendarIconButton(
            glyph = FluentIcons.CHEVRON_RIGHT,
            onClick = { onSelect(policy.goBack(selection)) },
            enabled = policy.canGoBack(selection),
            automationId = "CalendarPrevMonth",
            description = "חודש קודם",
        )
        CalendarTextButton(
            label = "היום",
            onClick = onToday,
            automationId = "CalendarToday",
            description = "חזרה לחודש הנוכחי",
        )
        CalendarIconButton(
            glyph = FluentIcons.CHEVRON_LEFT,
            onClick = { onSelect(policy.goForward(selection)) },
            enabled = policy.canGoForward(selection),
            automationId = "CalendarNextMonth",
            description = "חודש הבא",
        )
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
        CalendarIconButton(
            glyph = FluentIcons.ARROW_DOWNLOAD,
            onClick = onExport,
            enabled = policy.canExport(selection),
            automationId = "CalendarDownloadPdf",
            description = "הורדת לוח הלימוד כ-PDF",
        )
    }
    if (!policy.canExport(selection)) {
        Text(
            "ייצוא PDF זמין למחזור הנוכחי ולמחזור הבא החל משנה לפני תחילתו",
            style = MaterialTheme.typography.bodySmall,
            color = calendarPalette().secondaryText,
        )
    }
}

@Composable
private fun CalendarIconButton(
    glyph: String,
    onClick: () -> Unit,
    enabled: Boolean,
    automationId: String,
    description: String,
) {
    val palette = calendarPalette()
    OutlinedButton(
        onClick = onClick,
        enabled = enabled,
        modifier = Modifier
            .width(44.dp)
            .height(MIN_TOUCH_TARGET.dp)
            .automationResourceId(automationId, description),
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, palette.stroke),
        colors = ButtonDefaults.outlinedButtonColors(containerColor = palette.surface, contentColor = palette.ink),
        contentPadding = PaddingValues(0.dp),
    ) {
        FluentGlyph(
            glyph = glyph,
            color = palette.ink,
            size = 24.sp,
            modifier = Modifier.clearAndSetSemantics {},
        )
    }
}

@Composable
private fun CalendarTextButton(
    label: String,
    onClick: () -> Unit,
    automationId: String,
    description: String,
) {
    val palette = calendarPalette()
    OutlinedButton(
        onClick = onClick,
        modifier = Modifier
            .heightIn(min = 44.dp)
            .automationResourceId(automationId, description),
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, palette.stroke),
        colors = ButtonDefaults.outlinedButtonColors(containerColor = palette.surface, contentColor = palette.ink),
        contentPadding = PaddingValues(horizontal = 10.dp),
    ) {
        Text(label, fontSize = 14.sp)
    }
}

@Composable
private fun PeriodTitle(policy: LearningCalendarPolicy, selection: CalendarSelection) {
    val cycle = policy.displayedCycle(selection)
    val month = selection.month
    val title = when {
        selection.view == CalendarViewMode.YEAR -> "שנת ${yearLabel(month.year)}"
        selection.view == CalendarViewMode.CYCLE && cycle != null -> cycleLabel(cycle)
        else -> "${monthName(month.year, month.month)} ${yearLabel(month.year)}"
    }
    Text(
        text = title,
        fontSize = 22.sp,
        fontWeight = FontWeight.Bold,
        color = calendarPalette().text,
        textAlign = TextAlign.Center,
        modifier = Modifier
            .fillMaxWidth()
            .automationResourceId("CalendarPeriodTitle")
            .semantics { heading() },
    )
}

@Composable
private fun CyclePickerRow(
    policy: LearningCalendarPolicy,
    selection: CalendarSelection,
    onCycle: (CalendarSelection) -> Unit,
) {
    val cycle = policy.displayedCycle(selection)
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        CalendarPicker(
            label = cycle?.let(::cycleName) ?: "מחזור",
            options = (1..policy.nextCycle.number).map { it to cycleName(policy.schedule.cycle(it)) },
            onPick = { onCycle(policy.selectCycle(selection, it)) },
            modifier = Modifier.automationResourceId("CalendarCyclePicker"),
            fillWidth = false,
        )
        if (selection.view != CalendarViewMode.CYCLE && cycle != null) {
            Text(
                text = cycleLabel(cycle),
                fontSize = 12.sp,
                color = calendarPalette().secondaryText,
                modifier = Modifier.weight(1f),
            )
        }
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
    fillWidth: Boolean = true,
) {
    var expanded by remember { mutableStateOf(false) }
    val palette = calendarPalette()
    Box(modifier = modifier) {
        OutlinedButton(
            onClick = { expanded = true },
            contentPadding = PaddingValues(horizontal = 8.dp),
            shape = RoundedCornerShape(16.dp),
            border = BorderStroke(1.dp, palette.stroke),
            colors = ButtonDefaults.outlinedButtonColors(containerColor = palette.surface, contentColor = palette.text),
            modifier = Modifier
                // An unbounded fillMaxWidth would eat the row and starve weighted siblings
                // down to zero-width text that wraps one character per line.
                .then(if (fillWidth) Modifier.fillMaxWidth() else Modifier.widthIn(min = 120.dp))
                .heightIn(min = MIN_TOUCH_TARGET.dp)
                .semantics { contentDescription = label },
        ) {
            Text(
                label,
                fontSize = 14.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                textAlign = TextAlign.Center,
                modifier = if (fillWidth) Modifier.fillMaxWidth() else Modifier,
            )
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
