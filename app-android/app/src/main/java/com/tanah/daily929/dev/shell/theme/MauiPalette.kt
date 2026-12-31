package com.tanah.daily929.dev.shell.theme

import androidx.compose.ui.graphics.Color

// Canonical MAUI shades mirrored from app/BibleOnSite/Resources/Styles/Colors.xaml
// and app/BibleOnSite/Controls/AppButtonStyles.cs so Android surfaces reuse the
// reference palette instead of re-derived approximations.

internal val MauiGray50 = Color(0xFFF5F5F5)
internal val MauiGray100 = Color(0xFFE1E1E1)
internal val MauiGray200 = Color(0xFFC8C8C8)
internal val MauiGray300 = Color(0xFFACACAC)
internal val MauiGray350 = Color(0xFF9E9E9E)
internal val MauiGray400 = Color(0xFF919191)
internal val MauiGray450 = Color(0xFF808080)
internal val MauiGray500 = Color(0xFF6E6E6E)
internal val MauiGray600 = Color(0xFF404040)
internal val MauiGray700 = Color(0xFF333333)
internal val MauiGray900 = Color(0xFF212121)

internal val MauiPrimary = Color(0xFF1552AC)
internal val MauiAccentOnDark = Color(0xFFAACBFF)
internal val MauiTertiary = Color(0xFF0D3D7A)
internal val MauiSecondary = Color(0xFFE8F0FA)
internal val MauiSurfaceDark = Color(0xFF2D2D2D)

internal val DestructiveInkLight = Color(0xFFB00020)
internal val DestructiveInkDark = Color(0xFFFFB4AB)

// Shared action-button palette from AppButtonStyles.cs.
internal val ActionSurfaceDark = Color(0xFF243C5D)
internal val ActionStrokeLight = Color(0xFFE3E7ED)
internal val ActionStrokeDark = Color(0xFF334B6C)

// Shell canvas and bar surfaces mirrored from HomePage.xaml, SharedTopBar.cs,
// FloatingSearchBar.xaml.cs and ReaderBottomBar.xaml.cs.
internal val ShellCanvasDark = Color(0xFF111C2C)
internal val ShellCanvasLight = Color(0xFFF5F7FB)
internal val ShellBarSurfaceDark = Color(0xFF1D2D43)
internal val ShellBarStrokeLight = Color(0xFFD7E1F2)
internal val TopBarSeparatorLight = Color(0xFFDBE8F8)
internal val TopBarSeparatorDark = Color(0xFF47658E)

// Learning-calendar cell surfaces mirrored from LearningCalendarPage.xaml.
internal val CalendarCellLight = Color(0xFFF8FAFC)
internal val CalendarCellDark = Color(0xFF1A1F2E)

// Interpolated neutral shades that sit between two canonical ramp members.
// They are migration-time approximations kept to avoid visual drift; aligning
// them with the exact MAUI ramp members is tracked as follow-up polish.
internal val MauiGray075 = Color(0xFFE4E4E4)
internal val MauiGray275 = Color(0xFFB4B4B4)
internal val MauiGray575 = Color(0xFF4A4A4A)
