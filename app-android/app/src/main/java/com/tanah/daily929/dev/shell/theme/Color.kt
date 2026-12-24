package com.tanah.daily929.dev.shell.theme

import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color

private val BrandBlue = Color(0xFF1552AC)
private val BrandBlueLight = Color(0xFF4A7FC7)
private val BrandBlueDeep = Color(0xFF0D3D7A)
private val BrandBluePale = Color(0xFFE8F0FA)
private val BrandAccent = Color(0xFF2866E7)

/** Brand fallback scheme for light mode on API levels without dynamic color. */
internal val BrandLightColorScheme = lightColorScheme(
    primary = BrandBlue,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFD8E7FF),
    onPrimaryContainer = Color(0xFF001A41),
    secondary = BrandBlueLight,
    onSecondary = Color.White,
    secondaryContainer = BrandBluePale,
    onSecondaryContainer = BrandBlueDeep,
    tertiary = BrandAccent,
    onTertiary = Color.White,
    tertiaryContainer = BrandBluePale,
    onTertiaryContainer = BrandBlueDeep,
    background = Color.White,
    onBackground = Color(0xFF242424),
    surface = Color.White,
    onSurface = Color(0xFF242424),
    surfaceVariant = BrandBluePale,
    onSurfaceVariant = Color(0xFF565F6E),
    outline = Color(0xFFD7E1F2),
    outlineVariant = Color(0xFFE9EFF8),
)

/** Brand fallback scheme for dark mode on API levels without dynamic color. */
internal val BrandDarkColorScheme = darkColorScheme(
    primary = Color(0xFFA8C8FF),
    onPrimary = Color(0xFF00306B),
    primaryContainer = Color(0xFF1D4B91),
    onPrimaryContainer = Color(0xFFD8E7FF),
    secondary = Color(0xFFB7CBEA),
    onSecondary = Color(0xFF18324F),
    secondaryContainer = Color(0xFF334A68),
    onSecondaryContainer = Color(0xFFD5E3F7),
    tertiary = Color(0xFF9FC1FF),
    onTertiary = Color(0xFF0E346D),
    tertiaryContainer = Color(0xFF294D8D),
    onTertiaryContainer = Color(0xFFDCE8FF),
    background = Color(0xFF10161F),
    onBackground = Color(0xFFE1E7F0),
    surface = Color(0xFF10161F),
    onSurface = Color(0xFFE1E7F0),
    surfaceVariant = Color(0xFF26374E),
    onSurfaceVariant = Color(0xFFBAC7DA),
    outline = Color(0xFF728197),
    outlineVariant = Color(0xFF3E4E63),
)
