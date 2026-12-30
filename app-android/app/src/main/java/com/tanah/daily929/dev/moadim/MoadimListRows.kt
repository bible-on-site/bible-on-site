package com.tanah.daily929.dev.moadim

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.shell.FluentGlyph
import com.tanah.daily929.dev.shell.FluentIcons
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.theme.MauiAccentOnDark
import com.tanah.daily929.dev.shell.theme.MauiGray100
import com.tanah.daily929.dev.shell.theme.MauiGray275
import com.tanah.daily929.dev.shell.theme.MauiGray400
import com.tanah.daily929.dev.shell.theme.MauiGray500
import com.tanah.daily929.dev.shell.theme.MauiGray900
import com.tanah.daily929.dev.shell.theme.MauiPrimary
import com.tanah.daily929.dev.shell.theme.MauiSurfaceDark

@Composable
internal fun MoedMonthHeader(month: String) {
    Text(
        text = month,
        fontSize = 17.sp,
        fontWeight = FontWeight.Bold,
        color = if (isSystemInDarkTheme()) MauiAccentOnDark else MauiPrimary,
        modifier = Modifier
            .fillMaxWidth()
            .padding(start = 8.dp, end = 8.dp, top = 12.dp, bottom = 4.dp)
            .semantics { heading() },
    )
}

@Composable
internal fun MoedListRow(moed: Moed, onClick: () -> Unit) {
    val dark = isSystemInDarkTheme()
    Surface(
        onClick = onClick,
        shape = RoundedCornerShape(8.dp),
        color = if (dark) MauiSurfaceDark else Color.White,
        modifier = Modifier
            .fillMaxWidth()
            .automationResourceId("MoedRow", moed.name),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = moed.name,
                    fontSize = 16.sp,
                    color = if (dark) MauiGray100 else MauiGray900,
                    modifier = Modifier.automationResourceId("MoedName"),
                )
                moed.dateLabel?.takeIf { it.isNotEmpty() }?.let {
                    Text(
                        text = it,
                        fontSize = 13.sp,
                        color = if (dark) MauiGray275 else MauiGray500,
                    )
                }
            }
            FluentGlyph(
                glyph = FluentIcons.CHEVRON_CIRCLE_LEFT_SMALL,
                color = MauiGray400,
                size = 18.sp,
                modifier = Modifier.clearAndSetSemantics {},
            )
        }
    }
}
