package com.tanah.daily929.dev.shell

import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import com.tanah.daily929.dev.R
import com.tanah.daily929.dev.shell.theme.AlHeperekFace
import com.tanah.daily929.dev.shell.theme.ShellFontFamily
import com.tanah.daily929.dev.shell.theme.ShellTypography
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

/** Font-family wiring shared by Material text and platform Views. */
class ShellTypographyTest {
    /** Verifies all type roles retain the same three weight mappings. */
    @Test
    fun `all Material typography roles use Al Heperek`() {
        val styles = with(ShellTypography) {
            listOf(
                displayLarge, displayMedium, displaySmall,
                headlineLarge, headlineMedium, headlineSmall,
                titleLarge, titleMedium, titleSmall,
                bodyLarge, bodyMedium, bodySmall,
                labelLarge, labelMedium, labelSmall,
            )
        }
        for (style in styles) {
            assertSame(ShellFontFamily, style.fontFamily)
        }
        assertEquals(
            FontFamily(
                Font(R.font.al_heperek_regular, FontWeight.Normal),
                Font(R.font.al_heperek_semibold, FontWeight.SemiBold),
                Font(R.font.al_heperek_bold, FontWeight.Bold),
            ),
            ShellFontFamily,
        )
    }

    /** Verifies platform loaders target the shared asset filenames. */
    @Test
    fun `View weights have matching shared asset names`() {
        assertEquals("fonts/AlHeperekUI-Regular.ttf", AlHeperekFace.Regular.assetPath)
        assertEquals("fonts/AlHeperekUI-SemiBold.ttf", AlHeperekFace.SemiBold.assetPath)
        assertEquals("fonts/AlHeperekUI-Bold.ttf", AlHeperekFace.Bold.assetPath)
    }
}
