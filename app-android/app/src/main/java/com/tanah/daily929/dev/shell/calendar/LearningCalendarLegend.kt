package com.tanah.daily929.dev.shell.calendar

import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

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
