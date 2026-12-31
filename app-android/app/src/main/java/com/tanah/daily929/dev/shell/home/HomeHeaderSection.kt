package com.tanah.daily929.dev.shell.home

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.rotate
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.shell.FluentGlyph
import com.tanah.daily929.dev.shell.FluentIcons
import com.tanah.daily929.dev.shell.ShellCopy
import com.tanah.daily929.dev.shell.automationResourceId
import com.tanah.daily929.dev.shell.theme.ActionStrokeDark
import com.tanah.daily929.dev.shell.theme.ActionStrokeLight
import com.tanah.daily929.dev.shell.theme.ActionSurfaceDark
import com.tanah.daily929.dev.shell.theme.MauiAccentOnDark
import com.tanah.daily929.dev.shell.theme.MauiPrimary
import com.tanah.daily929.dev.shell.theme.ShellBarStrokeLight
import com.tanah.daily929.dev.shell.theme.ShellBarSurfaceDark

private const val LOGO_TILE_ROTATION = -8f

/**
 * The fixed home header band: wordmark and preferences affordance plus the
 * tappable global-search fake field. The field is intentionally not editable —
 * one tap pushes the search host.
 */
@Composable
internal fun HomeHeaderSection(
    onPreferences: () -> Unit,
    onSearch: () -> Unit,
) {
    val darkTheme = isSystemInDarkTheme()
    Column {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            HomeWordmark()
            HomePreferencesButton(darkTheme, onPreferences)
        }
        Spacer(modifier = Modifier.height(10.dp))
        HomeSearchFakeField(darkTheme, onSearch)
    }
}

@Composable
private fun HomeWordmark() {
    Row(
        horizontalArrangement = Arrangement.spacedBy(9.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .size(32.dp)
                .rotate(LOGO_TILE_ROTATION)
                .background(HomeBrandColors.brightBlue, RoundedCornerShape(9.dp)),
            contentAlignment = Alignment.Center,
        ) {
            FluentGlyph(
                glyph = FluentIcons.BOOK_OPEN,
                color = Color.White,
                size = 20.sp,
                modifier = Modifier.clearAndSetSemantics {},
            )
        }
        Text(
            text = ShellCopy.WORDMARK,
            color = if (isSystemInDarkTheme()) Color.White else HomeBrandColors.navy,
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold,
        )
    }
}

@Composable
private fun HomePreferencesButton(darkTheme: Boolean, onPreferences: () -> Unit) {
    OutlinedButton(
        onClick = onPreferences,
        modifier = Modifier
            .heightIn(min = 56.dp)
            .widthIn(min = 118.dp)
            .automationResourceId("HomePreferences", ShellCopy.PREFERENCES),
        shape = RoundedCornerShape(16.dp),
        border = BorderStroke(1.dp, if (darkTheme) ActionStrokeDark else ActionStrokeLight),
        colors = ButtonDefaults.outlinedButtonColors(
            containerColor = if (darkTheme) ActionSurfaceDark else Color.White,
            contentColor = if (darkTheme) MauiAccentOnDark else MauiPrimary,
        ),
        contentPadding = PaddingValues(horizontal = 14.dp, vertical = 0.dp),
    ) {
        FluentGlyph(FluentIcons.SETTINGS, if (darkTheme) Color.White else HomeBrandColors.brightBlue, 22.sp)
        Spacer(modifier = Modifier.width(8.dp))
        Text(ShellCopy.PREFERENCES, fontSize = 17.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun HomeSearchFakeField(darkTheme: Boolean, onSearch: () -> Unit) {
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .automationResourceId("HomeGlobalSearch", ShellCopy.SEARCH_PLACEHOLDER)
            .clickable(role = Role.Button, onClick = onSearch),
        shape = RoundedCornerShape(16.dp),
        color = if (darkTheme) ShellBarSurfaceDark else Color.White,
        border = BorderStroke(1.dp, if (darkTheme) ActionStrokeDark else ShellBarStrokeLight),
    ) {
        Row(
            modifier = Modifier.padding(horizontal = 16.dp, vertical = 13.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            FluentGlyph(
                glyph = FluentIcons.SEARCH,
                color = if (darkTheme) Color.White else HomeBrandColors.brightBlue,
                size = 23.sp,
                modifier = Modifier.clearAndSetSemantics {},
            )
            Text(
                text = ShellCopy.SEARCH_PLACEHOLDER,
                color = if (darkTheme) Color.White else HomeBrandColors.navy,
                fontSize = 16.sp,
                maxLines = 1,
            )
        }
    }
}

@Composable
internal fun HomeHero() {
    val ink = if (isSystemInDarkTheme()) Color.White else HomeBrandColors.navy
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom) {
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = ShellCopy.HERO_LINE_ONE,
                color = ink,
                fontSize = 43.sp,
                lineHeight = 44.sp,
                fontWeight = FontWeight.Bold,
            )
            Text(
                text = ShellCopy.HERO_LINE_TWO,
                color = ink,
                fontSize = 43.sp,
                lineHeight = 44.sp,
                fontWeight = FontWeight.Bold,
            )
        }
        Column(
            modifier = Modifier.padding(bottom = 7.dp),
            horizontalAlignment = Alignment.End,
        ) {
            Box(
                modifier = Modifier
                    .width(35.dp)
                    .height(5.dp)
                    .background(HomeBrandColors.brightBlue),
            )
            Spacer(modifier = Modifier.height(4.dp))
            Text(
                text = ShellCopy.HERO_TODAY,
                color = ink,
                fontSize = 13.sp,
            )
        }
    }
}
