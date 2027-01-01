package com.tanah.daily929.dev.shell.theme

import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection

/** Resolves the active Material 3 color scheme for API 31+ dynamic color or brand fallback. */
internal fun resolveColorScheme(
    darkTheme: Boolean,
    dynamicColor: Boolean,
    sdkInt: Int,
    dynamicDark: () -> ColorScheme,
    dynamicLight: () -> ColorScheme,
): ColorScheme = when {
    dynamicColor && sdkInt >= Build.VERSION_CODES.S && darkTheme -> dynamicDark()
    dynamicColor && sdkInt >= Build.VERSION_CODES.S -> dynamicLight()
    darkTheme -> BrandDarkColorScheme
    else -> BrandLightColorScheme
}

/**
 * The shell's Material 3 theme. The migrated app keeps the MAUI brand palette
 * rather than wallpaper-derived dynamic color, because the specified chrome,
 * tiles, and picker selection colors are brand identity rather than system
 * personalization. The shell's Hebrew surfaces stay RTL in every locale exactly
 * like the programmatic contract they replace.
 */
@Composable
internal fun BibleOnSiteTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    dynamicColor: Boolean = false,
    content: @Composable () -> Unit,
) {
    val context = LocalContext.current
    val colorScheme = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        resolveColorScheme(
            darkTheme = darkTheme,
            dynamicColor = dynamicColor,
            sdkInt = Build.VERSION.SDK_INT,
            dynamicDark = { dynamicDarkColorScheme(context) },
            dynamicLight = { dynamicLightColorScheme(context) },
        )
    } else {
        resolveColorScheme(
            darkTheme = darkTheme,
            dynamicColor = dynamicColor,
            sdkInt = Build.VERSION.SDK_INT,
            dynamicDark = { BrandDarkColorScheme },
            dynamicLight = { BrandLightColorScheme },
        )
    }
    MaterialTheme(
        colorScheme = colorScheme,
        typography = ShellTypography,
        shapes = ShellShapes,
    ) {
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
            content()
        }
    }
}
