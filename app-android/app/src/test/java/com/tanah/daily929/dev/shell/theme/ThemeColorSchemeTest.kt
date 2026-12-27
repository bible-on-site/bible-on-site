package com.tanah.daily929.dev.shell.theme

import android.os.Build
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color
import com.tanah.daily929.dev.reader.ui.ReaderTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

/** Host coverage for Material 3 dynamic/fallback scheme selection and WCAG contrast. */
class ThemeColorSchemeTest {
    private val sentinelDynamicLight = lightColorScheme(primary = Color(0xFF123456))
    private val sentinelDynamicDark = darkColorScheme(primary = Color(0xFF654321))

    /** Android 12+ uses dynamic light and dark schemes when dynamic color is enabled. */
    @Test
    fun `api 31 and above selects dynamic color schemes when enabled`() {
        val light = resolveColorScheme(
            darkTheme = false,
            dynamicColor = true,
            sdkInt = Build.VERSION_CODES.S,
            dynamicDark = { error("dark scheme should not be requested for light theme") },
            dynamicLight = { sentinelDynamicLight },
        )
        val dark = resolveColorScheme(
            darkTheme = true,
            dynamicColor = true,
            sdkInt = 35,
            dynamicDark = { sentinelDynamicDark },
            dynamicLight = { error("light scheme should not be requested for dark theme") },
        )
        assertSame(sentinelDynamicLight, light)
        assertSame(sentinelDynamicDark, dark)
    }

    /** Pre-Android 12 falls back to the explicit brand schemes without calling dynamic factories. */
    @Test
    fun `pre api 31 falls back to brand light and dark schemes`() {
        var dynamicCalled = false
        val light = resolveColorScheme(
            darkTheme = false,
            dynamicColor = true,
            sdkInt = Build.VERSION_CODES.R,
            dynamicDark = {
                dynamicCalled = true
                sentinelDynamicDark
            },
            dynamicLight = {
                dynamicCalled = true
                sentinelDynamicLight
            },
        )
        val dark = resolveColorScheme(
            darkTheme = true,
            dynamicColor = true,
            sdkInt = Build.VERSION_CODES.N,
            dynamicDark = {
                dynamicCalled = true
                sentinelDynamicDark
            },
            dynamicLight = {
                dynamicCalled = true
                sentinelDynamicLight
            },
        )
        assertFalse(dynamicCalled)
        assertEquals(BrandLightColorScheme, light)
        assertEquals(BrandDarkColorScheme, dark)
    }

    /** Disabling dynamic color forces the brand fallback even on API 35. */
    @Test
    fun `disabled dynamic color uses brand fallback on api 35`() {
        val failDynamic: () -> androidx.compose.material3.ColorScheme = {
            error("dynamic color factory must not run when disabled")
        }
        val light = resolveColorScheme(
            darkTheme = false,
            dynamicColor = false,
            sdkInt = 35,
            dynamicDark = failDynamic,
            dynamicLight = failDynamic,
        )
        val dark = resolveColorScheme(
            darkTheme = true,
            dynamicColor = false,
            sdkInt = 35,
            dynamicDark = failDynamic,
            dynamicLight = failDynamic,
        )
        assertEquals(BrandLightColorScheme, light)
        assertEquals(BrandDarkColorScheme, dark)
    }

    /** Brand light and dark schemes meet WCAG AA normal-text contrast (>= 4.5:1). */
    @Test
    fun `brand light and dark color schemes meet wcag aa contrast`() {
        assertContrastAtLeast(BrandLightColorScheme.onBackground, BrandLightColorScheme.background, 4.5)
        assertContrastAtLeast(BrandLightColorScheme.onSurface, BrandLightColorScheme.surface, 4.5)
        assertContrastAtLeast(BrandLightColorScheme.onPrimary, BrandLightColorScheme.primary, 4.5)
        assertContrastAtLeast(BrandDarkColorScheme.onBackground, BrandDarkColorScheme.background, 4.5)
        assertContrastAtLeast(BrandDarkColorScheme.onSurface, BrandDarkColorScheme.surface, 4.5)
        assertContrastAtLeast(BrandDarkColorScheme.onPrimary, BrandDarkColorScheme.primary, 4.5)
    }

    /** Native reader light and dark palettes meet WCAG AA normal-text contrast (>= 4.5:1). */
    @Test
    fun `reader light and dark palettes meet wcag aa contrast`() {
        assertContrastAtLeast(Color(ReaderTheme.bodyInk(false)), Color(ReaderTheme.pageBackground(false)), 4.5)
        assertContrastAtLeast(Color(ReaderTheme.bodyInk(true)), Color(ReaderTheme.pageBackground(true)), 4.5)
        assertContrastAtLeast(Color(ReaderTheme.commentaryInk(false)), Color(ReaderTheme.pageBackground(false)), 4.5)
        assertContrastAtLeast(Color(ReaderTheme.commentaryInk(true)), Color(ReaderTheme.pageBackground(true)), 4.5)
    }

    private fun assertContrastAtLeast(foreground: Color, background: Color, minimum: Double) {
        val ratio = contrastRatio(foreground, background)
        assertTrue("Expected contrast >= $minimum, got $ratio", ratio >= minimum)
    }

    private fun contrastRatio(first: Color, second: Color): Double {
        val l1 = relativeLuminance(first)
        val l2 = relativeLuminance(second)
        return (max(l1, l2) + 0.05) / (min(l1, l2) + 0.05)
    }

    private fun relativeLuminance(color: Color): Double {
        fun linear(channel: Float): Double =
            if (channel <= 0.03928f) channel / 12.92 else ((channel + 0.055) / 1.055).pow(2.4)
        return 0.2126 * linear(color.red) + 0.7152 * linear(color.green) + 0.0722 * linear(color.blue)
    }
}
