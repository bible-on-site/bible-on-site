package com.tanah.daily929.dev.shell.preferences

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import com.tanah.daily929.dev.shell.theme.MauiAccentOnDark
import com.tanah.daily929.dev.shell.theme.MauiGray100
import com.tanah.daily929.dev.shell.theme.MauiGray200
import com.tanah.daily929.dev.shell.theme.MauiGray350
import com.tanah.daily929.dev.shell.theme.MauiGray500
import com.tanah.daily929.dev.shell.theme.MauiGray700
import com.tanah.daily929.dev.shell.theme.MauiGray900
import com.tanah.daily929.dev.shell.theme.MauiPrimary

// The hardcoded MAUI settings palette shared by every preference control.

@Composable
internal fun preferenceSectionColor(): Color = if (isSystemInDarkTheme()) MauiAccentOnDark else MauiPrimary

@Composable
internal fun preferenceInk(): Color = if (isSystemInDarkTheme()) MauiGray100 else MauiGray900

@Composable
internal fun preferenceSecondaryInk(): Color = if (isSystemInDarkTheme()) MauiGray350 else MauiGray500

@Composable
internal fun preferenceCardColor(): Color = if (isSystemInDarkTheme()) MauiGray900 else Color.White

@Composable
internal fun preferenceBorderColor(): Color = if (isSystemInDarkTheme()) MauiGray700 else MauiGray200
