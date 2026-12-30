package com.tanah.daily929.dev.shell.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import com.tanah.daily929.dev.R

internal val ShellFontFamily = FontFamily(
    Font(R.font.al_heperek_regular, FontWeight.Normal),
    Font(R.font.al_heperek_semibold, FontWeight.SemiBold),
    Font(R.font.al_heperek_bold, FontWeight.Bold),
)

private val materialDefaults = Typography()

/** Material 3 type scale used by the shell, tuned to the existing Hebrew copy hierarchy. */
internal val ShellTypography = Typography(
    displayLarge = materialDefaults.displayLarge.copy(fontFamily = ShellFontFamily),
    displayMedium = TextStyle(
        fontFamily = ShellFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 34.sp,
        lineHeight = 40.sp,
    ),
    displaySmall = materialDefaults.displaySmall.copy(fontFamily = ShellFontFamily),
    headlineLarge = TextStyle(
        fontFamily = ShellFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 30.sp,
        lineHeight = 36.sp,
    ),
    headlineMedium = TextStyle(
        fontFamily = ShellFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 24.sp,
        lineHeight = 30.sp,
    ),
    headlineSmall = materialDefaults.headlineSmall.copy(fontFamily = ShellFontFamily),
    titleLarge = TextStyle(
        fontFamily = ShellFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 22.sp,
        lineHeight = 28.sp,
    ),
    titleMedium = TextStyle(
        fontFamily = ShellFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 15.sp,
        lineHeight = 21.sp,
    ),
    titleSmall = materialDefaults.titleSmall.copy(fontFamily = ShellFontFamily),
    bodyLarge = TextStyle(
        fontFamily = ShellFontFamily,
        fontWeight = FontWeight.Normal,
        fontSize = 15.sp,
        lineHeight = 22.sp,
    ),
    bodyMedium = TextStyle(
        fontFamily = ShellFontFamily,
        fontWeight = FontWeight.Normal,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    ),
    bodySmall = TextStyle(
        fontFamily = ShellFontFamily,
        fontWeight = FontWeight.Normal,
        fontSize = 12.sp,
        lineHeight = 17.sp,
    ),
    labelLarge = TextStyle(
        fontFamily = ShellFontFamily,
        fontWeight = FontWeight.Bold,
        fontSize = 14.sp,
        lineHeight = 20.sp,
    ),
    labelMedium = TextStyle(
        fontFamily = ShellFontFamily,
        fontWeight = FontWeight.Normal,
        fontSize = 13.sp,
        lineHeight = 18.sp,
    ),
    labelSmall = materialDefaults.labelSmall.copy(fontFamily = ShellFontFamily),
)
