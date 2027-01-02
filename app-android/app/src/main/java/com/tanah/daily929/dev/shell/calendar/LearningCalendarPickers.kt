package com.tanah.daily929.dev.shell.calendar

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.LocalTextStyle
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.calendar.HebrewCalendar
import com.tanah.daily929.dev.calendar.HebrewDateFormatting
import com.tanah.daily929.dev.calendar.learning.CalendarSelection
import com.tanah.daily929.dev.calendar.learning.CalendarViewMode
import com.tanah.daily929.dev.calendar.learning.LearningCalendarPolicy
import com.tanah.daily929.dev.calendar.learning.cycle
import com.tanah.daily929.dev.calendar.learning.cycleLabel
import com.tanah.daily929.dev.calendar.learning.cycleName
import com.tanah.daily929.dev.calendar.learning.displayedCycle
import com.tanah.daily929.dev.calendar.learning.selectCycle
import com.tanah.daily929.dev.shell.automationResourceId

@Composable
internal fun CyclePickerRow(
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

internal fun monthName(year: Int, month: Int): String =
    HebrewDateFormatting.monthName(month, HebrewCalendar.isLeapYear(year))

@Composable
internal fun CalendarPicker(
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
